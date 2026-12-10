import { reportError } from '@/lib/alerts';
import type { SupabaseClient } from '@supabase/supabase-js';
import { notifySlack, logToCrm, type PortalCaller } from '@/lib/portal-server';
import { PORTAL_COMMENT_SUFFIX } from '@/lib/production';
import { parseChapters, tagNote } from '@/lib/chapters';
import { LOOKS_GOOD_NOTE } from '@/lib/portal/potato';

/**
 * A client's revision note on one of their videos, from the Production page or
 * from TipTop. One code path so both behave identically:
 *
 *  1. The note lands on the editor's CRM card, tagged "[0:42 · Hook] …".
 *  2. A note on a card that already passed review (Quality check / Approved)
 *     moves it back to Revising, or to Editing on boards without one (the CRM
 *     retired Revising on Oct 30 2026). The CRM won't let a card into quality
 *     control while any comment is unresolved, so the note cannot be skipped.
 *     Posted videos are not moved (they're live); the team is told instead.
 *  3. Slack (#revisions when configured) names the card's editor.
 */

const REOPEN_FROM = new Set(['pending quality control', 'quality control', 'qc', 'pending client approval', 'client approval', 'pending customer review', 'pending client review', 'pending customer approval', 'customer review', 'client review', 'approved']);
const LIVE = new Set(['posted', 'published', 'live']);

export type NoteResult =
  | { ok: true; comment: { id: string; body: string; created_at: string }; title: string; reopened: boolean; postedAlready: boolean }
  | { ok: false; status: number; message: string };

export async function linkedBoardIds(db: SupabaseClient, clientId: string): Promise<string[] | null> {
  const { data, error } = await db.from('portal_client_boards').select('board_id').eq('client_id', clientId);
  if (error) return null;
  return (data ?? []).map((r: { board_id: string }) => r.board_id);
}

/**
 * Every card a client may see: the cards on their linked boards, plus cards
 * shared with them one by one (portal_client_cards: a podcast guest's clips on
 * the show's shared boards). Null when the board links can't be read.
 */
export interface CardScope {
  boardIds: string[];
  sharedIds: string[];
}

export async function clientCardScope(db: SupabaseClient, clientId: string): Promise<CardScope | null> {
  // Before the migration runs the shared-cards table doesn't exist: no shared cards, nothing breaks.
  const [boardIds, { data }] = await Promise.all([
    linkedBoardIds(db, clientId),
    db.from('portal_client_cards').select('card_id').eq('client_id', clientId),
  ]);
  if (boardIds === null) return null;
  return { boardIds, sharedIds: (data ?? []).map((r: { card_id: string }) => r.card_id) };
}

export function cardVisible(scope: CardScope, card: { id: string; board_id: string }): boolean {
  return scope.boardIds.includes(card.board_id) || scope.sharedIds.includes(card.id);
}

/**
 * The client-approval gate. A board with a "Pending Client Approval" column
 * shows the client a card only once it reaches that column (or anything
 * after it): editing and our own quality check stay internal. A card the
 * client has already left notes on stays visible when it goes back to
 * Revising, so their notes never vanish. Boards without the column (older
 * boards) show every card, as before.
 */
export const CLIENT_GATE = /(client|customer)\s*(approval|review)/i;

interface GateList { id: string; board_id: string; name: string; sort: number; role: string | null }

export function gateOpen(
  lists: GateList[],
  card: { board_id: string; list_id: string },
): boolean {
  const own = lists.filter((l) => l.board_id === card.board_id);
  const gate = own.filter((l) => (l.role ?? 'step') === 'step' && CLIENT_GATE.test(l.name)).sort((a, b) => a.sort - b.sort)[0];
  if (!gate) return true;
  const col = own.find((l) => l.id === card.list_id);
  if (!col || col.role === 'scrap') return false;
  return col.sort >= gate.sort;
}

/** The cards in this list the client may see under the gate (see CLIENT_GATE). */
export async function openToClient<T extends { id: string; board_id: string; list_id: string }>(db: SupabaseClient, cards: T[]): Promise<T[]> {
  if (!cards.length) return cards;
  const crm = db.schema('crm');
  const { data: lists, error } = await crm
    .from('content_lists')
    .select('id, board_id, name, sort, role')
    .in('board_id', [...new Set(cards.map((c) => c.board_id))])
    .eq('archived', false);
  // Can't read the columns: fail closed, never leak an unreviewed cut.
  if (error) return [];
  const rows = (lists ?? []) as GateList[];
  const open = cards.filter((c) => gateOpen(rows, c));
  const held = cards.filter((c) => !gateOpen(rows, c));
  if (!held.length) return open;
  // Already in the client's hands once: their own notes keep it on their page.
  const { data: notes } = await crm.from('content_comments').select('card_id').in('card_id', held.map((c) => c.id)).like('author_name', `%${PORTAL_COMMENT_SUFFIX}`);
  const engaged = new Set((notes ?? []).map((n: { card_id: string }) => n.card_id));
  const keep = new Set([...open.map((c) => c.id), ...held.filter((c) => engaged.has(c.id)).map((c) => c.id)]);
  return cards.filter((c) => keep.has(c.id));
}

/** One card: in scope AND past the gate. */
export async function cardOpen(db: SupabaseClient, scope: CardScope, card: { id: string; board_id: string; list_id: string }): Promise<boolean> {
  if (!cardVisible(scope, card)) return false;
  return (await openToClient(db, [card])).length === 1;
}

/**
 * The live cards in scope, with the given columns (must include id and
 * board_id). Two reads (by board, by id), merged, so a shared card that also
 * sits on a linked board appears once.
 */
export async function cardsInScope<T extends { id: string; board_id: string }>(
  db: SupabaseClient,
  scope: CardScope,
  columns: string,
): Promise<{ data: T[]; error: string | null }> {
  const crm = db.schema('crm');
  // The gate needs each card's column.
  if (!/\blist_id\b/.test(columns)) columns = `${columns}, list_id`;
  const [byBoard, byId] = await Promise.all([
    scope.boardIds.length
      ? crm.from('content_cards').select(columns).in('board_id', scope.boardIds).eq('archived', false).eq('is_template', false).order('sort')
      : Promise.resolve({ data: [] as T[], error: null }),
    scope.sharedIds.length
      ? crm.from('content_cards').select(columns).in('id', scope.sharedIds).eq('archived', false).order('sort')
      : Promise.resolve({ data: [] as T[], error: null }),
  ]);
  const error = byBoard.error?.message ?? byId.error?.message ?? null;
  const seen = new Set<string>();
  const merged = [...((byBoard.data ?? []) as unknown as T[]), ...((byId.data ?? []) as unknown as T[])].filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
  const open = new Set((await openToClient(db, merged as unknown as Array<{ id: string; board_id: string; list_id: string }>)).map((c) => c.id));
  return { data: merged.filter((c) => open.has(c.id)), error };
}

/** Boards that hold any card in scope: the linked ones, plus the boards shared cards sit on. */
export function scopeBoardIds(scope: CardScope, cards: Array<{ board_id: string }>): string[] {
  return [...new Set([...scope.boardIds, ...cards.map((c) => c.board_id)])];
}

interface CardRef { id: string; board_id: string; list_id: string }

/** Sends a card that already passed review back to Revising (else Editing). Posted cards stay put. */
export async function reopenIfPastReview(
  db: SupabaseClient,
  card: CardRef,
): Promise<{ reopened: boolean; postedAlready: boolean; column: string; movedTo: string | null }> {
  const crm = db.schema('crm');
  const { data: lists } = await crm.from('content_lists').select('id, name').eq('board_id', card.board_id).eq('archived', false);
  const column = (lists ?? []).find((l: { id: string }) => l.id === card.list_id)?.name ?? '';
  const named = (n: string) => (lists ?? []).find((l: { name: string }) => l.name.trim().toLowerCase() === n);
  const back = named('revising') ?? named('editing');
  const key = column.trim().toLowerCase();
  let reopened = false;
  if (REOPEN_FROM.has(key) && back) {
    const { error } = await crm.from('content_cards').update({ list_id: back.id }).eq('id', card.id);
    if (error) reportError('[portal] reopen failed', error.message);
    else reopened = true;
  }
  return { reopened, postedAlready: LIVE.has(key), column, movedTo: reopened && back ? back.name : null };
}

function statusLine(r: { reopened: boolean; postedAlready: boolean; column: string; movedTo?: string | null }): string {
  if (r.reopened) return `Moved from ${r.column} back to *${r.movedTo || 'Revising'}*.`;
  if (r.postedAlready) return `:warning: This video is already *${r.column}*. It was not moved; decide whether to re-cut.`;
  return r.column ? `In *${r.column}*.` : '';
}

/**
 * Deliverable notes on a video tied to an editor's card (portal_assets.crm_card_id)
 * are copied onto that card when the client sends them, tagged with the cut's
 * chapters, so the editor works from one place.
 */
export async function mirrorNotesToCard(
  db: SupabaseClient,
  caller: PortalCaller,
  cardId: string,
  label: string,
  notes: Array<{ t: number | null; body: string }>,
  chapters: unknown,
): Promise<void> {
  if (!notes.length) return;
  const crm = db.schema('crm');
  const { data: card } = await crm.from('content_cards').select('id, title, board_id, list_id, editor, assignee_name').eq('id', cardId).maybeSingle();
  if (!card) return;
  const ch = parseChapters(chapters ?? []);
  const { error } = await crm.from('content_comments').insert(
    notes.map((n) => ({
      card_id: card.id,
      author_name: caller.displayName + PORTAL_COMMENT_SUFFIX,
      body: tagNote(`${n.body} (${label})`, n.t, ch),
    })),
  );
  if (error) {
    reportError('[portal] mirror to card failed', error.message);
    return;
  }
  const r = await reopenIfPastReview(db, card);
  const who = card.editor || card.assignee_name;
  const status = statusLine(r);
  await notifySlack(
    `*Client revision* — ${caller.businessName} on "${card.title}"${who ? ` · editor: *${who}*` : ''}\n${notes.length} note${notes.length === 1 ? '' : 's'} from ${label} added to the card.${status ? `\n${status}` : ''}`,
    'revisions',
  );
}

export async function postClientNote(
  db: SupabaseClient,
  caller: PortalCaller,
  cardId: string,
  note: string,
  seconds: number | null,
): Promise<NoteResult> {
  const crm = db.schema('crm');
  const { data: card } = await crm
    .from('content_cards')
    .select('id, title, board_id, list_id, description, editor, assignee_name')
    .eq('id', cardId)
    .maybeSingle();
  const scope = await clientCardScope(db, caller.clientId);
  if (scope === null) return { ok: false, status: 503, message: 'Video notes are not switched on for your account yet.' };
  // A guessed id from someone else's board is indistinguishable from a missing one.
  if (!card || !(await cardOpen(db, scope, card))) return { ok: false, status: 404, message: 'Not found' };

  const t = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  const { data: comment, error } = await crm
    .from('content_comments')
    .insert({ card_id: card.id, author_name: caller.displayName + PORTAL_COMMENT_SUFFIX, body: tagNote(note, t, parseChapters(card.description ?? '')) })
    .select('id, body, created_at')
    .single();
  if (error || !comment) {
    reportError('[portal] production note failed', error?.message);
    return { ok: false, status: 500, message: 'Could not send that.' };
  }

  const { reopened, postedAlready, column, movedTo } = await reopenIfPastReview(db, card);

  const who = card.editor || card.assignee_name;
  const status = statusLine({ reopened, postedAlready, column, movedTo });
  await Promise.all([
    notifySlack(
      `*Client revision* — ${caller.businessName} on "${card.title}"${who ? ` · editor: *${who}*` : ''}\n> ${comment.body.slice(0, 500)}${status ? `\n${status}` : ''}`,
      'revisions',
    ),
    logToCrm(db, caller, `Revision note on "${card.title}": ${comment.body.slice(0, 200)}${reopened ? ' (reopened for revisions)' : ''}`),
  ]);

  return { ok: true, comment, title: card.title, reopened, postedAlready };
}

/**
 * The client is happy with the cut. Leaves a resolved "Looks good" comment on the
 * editor's card (so it never blocks Revising) and pings the team to move it on.
 * This is what passes the Hot Potato back after a cut lands.
 */
export async function approveCut(
  db: SupabaseClient,
  caller: PortalCaller,
  cardId: string,
): Promise<{ ok: true } | { ok: false; status: number; message: string }> {
  const crm = db.schema('crm');
  const { data: card } = await crm.from('content_cards').select('id, title, board_id, list_id, video_url, editor, assignee_name').eq('id', cardId).maybeSingle();
  const scope = await clientCardScope(db, caller.clientId);
  if (scope === null) return { ok: false, status: 503, message: 'Video notes are not switched on for your account yet.' };
  if (!card || !(await cardOpen(db, scope, card))) return { ok: false, status: 404, message: 'Not found' };
  if (!card.video_url) return { ok: false, status: 400, message: 'There is no cut to approve yet.' };

  const { error } = await crm
    .from('content_comments')
    .insert({ card_id: card.id, author_name: caller.displayName + PORTAL_COMMENT_SUFFIX, body: LOOKS_GOOD_NOTE, resolved: true });
  if (error) {
    reportError('[portal] looks-good failed', error.message);
    return { ok: false, status: 500, message: 'Could not send that.' };
  }
  const who = card.editor || card.assignee_name;
  // Waiting on the client's approval: their "Looks good" is the approval, so the card moves on by itself.
  const { data: lists } = await crm.from('content_lists').select('id, name').eq('board_id', card.board_id).eq('archived', false);
  const here = (lists ?? []).find((l: { id: string }) => l.id === card.list_id);
  const approved = (lists ?? []).find((l: { name: string }) => l.name.trim().toLowerCase() === 'approved');
  let moved = false;
  if (here && CLIENT_GATE.test(here.name) && approved) {
    const { error: moveErr } = await crm.from('content_cards').update({ list_id: approved.id }).eq('id', card.id);
    if (moveErr) reportError('[portal] approve move failed', moveErr.message);
    else moved = true;
  }
  await Promise.all([
    notifySlack(`*Looks good* — ${caller.businessName} approved "${card.title}" in the portal${who ? ` · editor: *${who}*` : ''}. ${moved ? 'Moved to *Approved*.' : 'Move it to Approved.'}`, 'revisions'),
    logToCrm(db, caller, `Approved the cut of "${card.title}" in the portal.`),
  ]);
  return { ok: true };
}
