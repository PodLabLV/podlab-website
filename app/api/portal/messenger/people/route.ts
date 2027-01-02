import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { listPeople, loadSuppressed, score, type ListFilters, type PersonRow } from '@/lib/messenger/store';
import { cleanText } from '@/lib/messenger/normalize';
import type { Group } from '@/lib/messenger/suggest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The list.
 *
 * GET    ?q&group&sorted&source&location&work&since&phone=1&email=1&tag&order&page&size
 * PATCH  { ids: string[] (≤ 100), group }          sort people (bulk accept is this too)
 * PATCH  { id, closeness?, flags?, tags?, first_name?, last_name?, company?, title?, city?, region? }
 *        edit one person; edited fields are never overwritten by a later sync
 */

const GROUPS: Group[] = ['warm', 'cold', 'review', 'dnc'];
const SOURCES = ['google', 'vcf', 'csv', 'linkedin'];
const FLAGS = ['family', 'friend', 'client', 'team'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const p = new URL(req.url).searchParams;
  const pick = <T extends string>(v: string | null, list: readonly T[]) => (v && (list as readonly string[]).includes(v) ? (v as T) : undefined);
  const since = p.get('since');
  const f: ListFilters = {
    q: p.get('q') ?? undefined,
    group: pick(p.get('group'), GROUPS),
    sorted: pick(p.get('sorted'), ['yes', 'no'] as const),
    source: pick(p.get('source'), SOURCES),
    location: p.get('location') ?? undefined,
    work: p.get('work') ?? undefined,
    contactSince: since && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : undefined,
    hasPhone: p.get('phone') === '1',
    hasEmail: p.get('email') === '1',
    tag: cleanText(p.get('tag'))?.toLowerCase() ?? undefined,
    order: pick(p.get('order'), ['fit', 'name', 'recent'] as const),
    page: Number(p.get('page')) || 0,
    pageSize: Number(p.get('size')) || 50,
  };
  try {
    return NextResponse.json(await listPeople(db, m.clientId, f), { headers: noStore });
  } catch {
    return bad('Could not load the list.', 500);
  }
}

/** Sorting someone as do-not-contact suppresses their phones and emails everywhere; un-sorting lifts only the customer's own mark. */
async function syncSuppressions(db: ReturnType<typeof admin>, clientId: string, rows: Array<Pick<PersonRow, 'phones' | 'emails'>>, dnc: boolean) {
  const idents = rows.flatMap((r) => [...r.phones.map((value) => ({ kind: 'phone', value })), ...r.emails.map((value) => ({ kind: 'email', value }))]);
  if (!idents.length) return;
  if (dnc) {
    await db.from('messenger_suppressions').upsert(
      idents.map((i) => ({ client_id: clientId, ...i, reason: 'customer' })),
      { onConflict: 'client_id,kind,value', ignoreDuplicates: true },
    );
  } else {
    for (const kind of ['phone', 'email']) {
      const values = idents.filter((i) => i.kind === kind).map((i) => i.value);
      if (values.length) await db.from('messenger_suppressions').delete().eq('client_id', clientId).eq('kind', kind).eq('reason', 'customer').in('value', values);
    }
  }
}

export async function PATCH(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return bad('Bad request');
  }
  const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };

  // Bulk sort.
  if (Array.isArray(body.ids)) {
    const ids = body.ids.filter((x): x is string => typeof x === 'string' && UUID.test(x));
    if (!ids.length || ids.length > 100 || ids.length !== body.ids.length) return bad('Send 1 to 100 ids.');
    const group = body.group === null ? null : GROUPS.includes(body.group as Group) ? (body.group as Group) : undefined;
    if (group === undefined) return bad('Unknown group.');
    const { data: before } = await db.from('messenger_people').select('id, phones, emails, sort_group').eq('client_id', m.clientId).in('id', ids);
    const rows = (before ?? []) as Array<Pick<PersonRow, 'id' | 'phones' | 'emails' | 'sort_group'>>;
    const { error } = await db
      .from('messenger_people')
      .update({ sort_group: group, sorted_by: group ? m.actor : null, sorted_at: group ? new Date().toISOString() : null, updated_at: new Date().toISOString() })
      .eq('client_id', m.clientId)
      .in('id', ids);
    if (error) return bad('Could not save.', 500);
    if (group === 'dnc') await syncSuppressions(db, m.clientId, rows, true);
    const leftDnc = rows.filter((r) => r.sort_group === 'dnc' && group !== 'dnc');
    if (leftDnc.length) await syncSuppressions(db, m.clientId, leftDnc, false);
    await audit(db, m.clientId, m.actor, 'sort', { count: rows.length, group });
    return NextResponse.json({ ok: true, updated: rows.length }, { headers: noStore });
  }

  // Edit one person.
  if (typeof body.id !== 'string' || !UUID.test(body.id)) return bad('id required');
  const { data: found } = await db.from('messenger_people').select('*').eq('client_id', m.clientId).eq('id', body.id).maybeSingle();
  if (!found) return bad('Not found.', 404);
  const p = found as PersonRow;
  const next: PersonRow = { ...p };
  const edited = new Set(p.edited_fields);

  if ('closeness' in body) {
    if (body.closeness !== null && !['close', 'know', 'barely'].includes(body.closeness as string)) return bad('Unknown closeness.');
    next.closeness = body.closeness as PersonRow['closeness'];
  }
  if ('flags' in body) {
    if (!Array.isArray(body.flags) || body.flags.some((f) => !FLAGS.includes(f as string))) return bad('Unknown flag.');
    next.flags = [...new Set(body.flags as string[])];
  }
  if ('tags' in body) {
    if (!Array.isArray(body.tags) || body.tags.length > 20) return bad('Up to 20 tags.');
    next.tags = [...new Set(body.tags.map((t) => cleanText(t)?.toLowerCase().slice(0, 40)).filter((t): t is string => Boolean(t)))];
  }
  if ('first_name' in body || 'last_name' in body) {
    if ('first_name' in body) next.first_name = cleanText(body.first_name);
    if ('last_name' in body) next.last_name = cleanText(body.last_name);
    next.display_name = [next.first_name, next.last_name].filter(Boolean).join(' ') || p.display_name;
    edited.add('name');
  }
  for (const k of ['company', 'title', 'city', 'region'] as const) {
    if (k in body) {
      next[k] = cleanText(body[k]);
      edited.add(k);
    }
  }
  next.edited_fields = [...edited];
  Object.assign(next, score(next, await loadSuppressed(db, m.clientId), goal));
  const { error } = await db
    .from('messenger_people')
    .update({
      closeness: next.closeness,
      flags: next.flags,
      tags: next.tags,
      first_name: next.first_name,
      last_name: next.last_name,
      display_name: next.display_name,
      company: next.company,
      title: next.title,
      city: next.city,
      region: next.region,
      edited_fields: next.edited_fields,
      suggested_group: next.suggested_group,
      suggested_reason: next.suggested_reason,
      fit_score: next.fit_score,
      fit_reason: next.fit_reason,
      updated_at: new Date().toISOString(),
    })
    .eq('client_id', m.clientId)
    .eq('id', p.id);
  if (error) return bad('Could not save.', 500);
  return NextResponse.json({ ok: true, person: next }, { headers: noStore });
}
