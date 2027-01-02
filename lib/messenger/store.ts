/**
 * Messenger Lab: database side. Every function takes clientId from the caller
 * (lib/messenger/access.ts) and filters on it; the composite foreign keys in
 * the migration back that up in the database.
 */

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cleanContact, contactKey, type Contact, type SourceKind } from './normalize';
import { addToIndex, emptyIndex, foldContact, identifiersOf, personFromContact, planMerge, type MergeIndex, type PersonFields } from './merge';
import { fitScore, suggestGroup, type Goal, type Group } from './suggest';

const PAGE = 1000;
const CHUNK = 500;

export interface PersonRow extends PersonFields {
  id: string;
  client_id: string;
  closeness: 'close' | 'know' | 'barely' | null;
  flags: string[];
  tags: string[];
  suggested_group: Group;
  suggested_reason: string;
  fit_score: number;
  fit_reason: string;
  sort_group: Group | null;
  sorted_by: string | null;
  sorted_at: string | null;
  created_at?: string;
  updated_at?: string;
}

function fail(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Read every row of a query in pages (PostgREST caps a response at 1,000). */
export async function readAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    fail('read', error);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

const chunks = <T,>(list: T[], n = CHUNK): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
};

export async function loadSuppressed(db: SupabaseClient, clientId: string): Promise<Set<string>> {
  const rows = await readAll<{ kind: string; value: string }>((a, b) =>
    db.from('messenger_suppressions').select('kind, value').eq('client_id', clientId).range(a, b),
  );
  return new Set(rows.map((r) => `${r.kind}:${r.value}`));
}

/** Suggested group and fit for one person, from the rules. */
export function score(p: PersonRow | (PersonFields & Partial<PersonRow>), suppressed: Set<string>, goal: Goal): Pick<PersonRow, 'suggested_group' | 'suggested_reason' | 'fit_score' | 'fit_reason'> {
  const rulesInput = {
    display_name: p.display_name,
    first_name: p.first_name,
    last_name: p.last_name,
    company: p.company,
    title: p.title,
    city: p.city,
    region: p.region,
    phones: p.phones,
    emails: p.emails,
    profile_links: p.profile_links,
    closeness: p.closeness ?? null,
    flags: p.flags ?? [],
    last_contact_at: p.last_contact_at,
  };
  const isSuppressed = identifiersOf(p).some((k) => suppressed.has(k));
  const g = suggestGroup(rulesInput, isSuppressed);
  const f = fitScore(rulesInput, g.group, goal);
  return { suggested_group: g.group, suggested_reason: g.reason, fit_score: f.score, fit_reason: f.reason };
}

async function loadIndex(db: SupabaseClient, clientId: string): Promise<MergeIndex> {
  const index = emptyIndex();
  const [people, keys] = await Promise.all([
    readAll<{ id: string; first_name: string | null; last_name: string | null; display_name: string; phones: string[]; emails: string[] }>((a, b) =>
      db.from('messenger_people').select('id, first_name, last_name, display_name, phones, emails').eq('client_id', clientId).order('id').range(a, b),
    ),
    readAll<{ source: string; external_key: string }>((a, b) =>
      db.from('messenger_source_records').select('source, external_key').eq('client_id', clientId).order('id').range(a, b),
    ),
  ]);
  for (const p of people) addToIndex(index, { id: p.id, firstName: p.first_name, lastName: p.last_name, displayName: p.display_name, phones: p.phones, emails: p.emails });
  for (const k of keys) index.seenKeys.add(`${k.source}|${k.external_key}`);
  return index;
}

async function loadPeople(db: SupabaseClient, clientId: string, ids: string[]): Promise<Map<string, PersonRow>> {
  const out = new Map<string, PersonRow>();
  for (const part of chunks([...new Set(ids)], 200)) {
    const { data, error } = await db.from('messenger_people').select('*').eq('client_id', clientId).in('id', part);
    fail('people read', error);
    for (const r of (data ?? []) as PersonRow[]) out.set(r.id, r);
  }
  return out;
}

/**
 * A batch mixes new people (no created_at) with existing ones (with it), and a
 * bulk upsert sends the union of keys: without defaultToNull: false the new
 * rows would get created_at = null instead of the column default.
 */
async function writePeople(db: SupabaseClient, rows: PersonRow[]): Promise<void> {
  for (const part of chunks(rows)) {
    const { error } = await db.from('messenger_people').upsert(part.map((r) => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: 'id', defaultToNull: false });
    fail('people write', error);
  }
}

async function writeIdentifiers(db: SupabaseClient, clientId: string, people: Array<{ id: string; phones: string[]; emails: string[] }>): Promise<void> {
  const rows = people.flatMap((p) => [
    ...p.phones.map((value) => ({ client_id: clientId, person_id: p.id, kind: 'phone', value })),
    ...p.emails.map((value) => ({ client_id: clientId, person_id: p.id, kind: 'email', value })),
  ]);
  for (const part of chunks(rows)) {
    const { error } = await db.from('messenger_identifiers').upsert(part, { onConflict: 'client_id,kind,value,person_id', ignoreDuplicates: true });
    fail('identifiers write', error);
  }
}

export interface ImportResult {
  added: number;
  merged: number;
  skipped: number;
  suggestions: number;
}

/**
 * Apply one batch of contacts to a customer's list. Contacts are re-cleaned
 * here: nothing the browser sent is trusted as is. Batches of one import must
 * be sent one after another (the UI does), so each sees the last one's people.
 */
export async function applyContacts(
  db: SupabaseClient,
  clientId: string,
  goal: Goal,
  opts: { source: SourceKind; importId: string | null; connectionId?: string | null },
  raw: Array<Partial<Contact>>,
): Promise<ImportResult> {
  const contacts: Contact[] = [];
  let invalid = 0;
  for (const r of raw) {
    const c = cleanContact(r);
    if (c) contacts.push(c);
    else invalid++;
  }
  const incoming = await Promise.all(contacts.map(async (contact) => ({ key: await contactKey(opts.source, contact), contact })));

  const index = await loadIndex(db, clientId);
  const plan = planMerge(index, opts.source, incoming, randomUUID);
  const suppressed = await loadSuppressed(db, clientId);

  const attachIds = plan.steps.filter((s) => s.kind === 'attach').map((s) => (s as { personId: string }).personId);
  const existing = await loadPeople(db, clientId, attachIds);
  const touched = new Map<string, PersonRow>();
  const records: Array<Record<string, unknown>> = [];

  for (const step of plan.steps) {
    if (step.kind === 'skip') continue;
    let row = touched.get(step.personId) ?? existing.get(step.personId);
    if (!row) {
      // Created by this batch (or by an earlier step of it).
      const base = personFromContact(step.contact, opts.source);
      row = {
        ...base,
        id: step.personId,
        client_id: clientId,
        closeness: null,
        flags: [],
        tags: [],
        suggested_group: 'review',
        suggested_reason: '',
        fit_score: 0,
        fit_reason: '',
        sort_group: null,
        sorted_by: null,
        sorted_at: null,
      };
    } else {
      row = { ...row, ...foldContact(row, step.contact, opts.source) };
    }
    touched.set(step.personId, row);
    records.push({
      client_id: clientId,
      person_id: step.personId,
      import_id: opts.importId,
      connection_id: opts.connectionId ?? null,
      source: opts.source,
      external_key: step.key,
      fields: step.contact,
    });
  }

  const rows = [...touched.values()].map((r) => ({ ...r, ...score(r, suppressed, goal) }));
  await writePeople(db, rows);
  await writeIdentifiers(db, clientId, rows);
  for (const part of chunks(records)) {
    const { error } = await db.from('messenger_source_records').upsert(part, { onConflict: 'client_id,source,external_key', ignoreDuplicates: true });
    fail('source records write', error);
  }
  if (plan.suggestions.length) {
    const sugg = plan.suggestions.map((s) => {
      const [a, b] = [s.a, s.b].sort();
      return { client_id: clientId, person_a: a, person_b: b, reason: s.reason };
    });
    for (const part of chunks(sugg)) {
      const { error } = await db.from('messenger_merge_suggestions').upsert(part, { onConflict: 'client_id,person_a,person_b', ignoreDuplicates: true });
      fail('suggestions write', error);
    }
  }
  // A provider contact we already have (same Google id) may have changed since:
  // refresh its record and rebuild the person. Files have no ids, so a changed
  // row in a file is simply a new contact.
  let updated = 0;
  const seenAgain = new Set(plan.steps.filter((s) => s.kind === 'skip' && s.reason === 'already imported').map((s) => s.key));
  const refreshable = incoming.filter((i) => seenAgain.has(i.key) && i.key.startsWith('id:'));
  if (refreshable.length) {
    const byKey = new Map(refreshable.map((i) => [i.key, i.contact]));
    const toRebuild = new Set<string>();
    for (const part of chunks([...byKey.keys()], 200)) {
      const { data, error } = await db
        .from('messenger_source_records')
        .select('id, person_id, external_key, fields')
        .eq('client_id', clientId)
        .eq('source', opts.source)
        .in('external_key', part);
      fail('records read', error);
      for (const r of (data ?? []) as Array<{ id: string; person_id: string; external_key: string; fields: Contact }>) {
        const next = byKey.get(r.external_key)!;
        if (JSON.stringify(r.fields) === JSON.stringify(next)) continue;
        const { error: e2 } = await db.from('messenger_source_records').update({ fields: next }).eq('client_id', clientId).eq('id', r.id);
        fail('record update', e2);
        toRebuild.add(r.person_id);
      }
    }
    for (const id of toRebuild) await rebuildPerson(db, clientId, id, goal, suppressed);
    updated = toRebuild.size;
  }

  return { added: plan.counts.added, merged: plan.counts.merged + updated, skipped: plan.counts.skipped - updated + invalid, suggestions: plan.suggestions.length };
}

/** Re-run the rules on every person: after the goal or the do-not-contact list changes. */
export async function rescoreAll(db: SupabaseClient, clientId: string, goal: Goal): Promise<number> {
  const suppressed = await loadSuppressed(db, clientId);
  const people = await readAll<PersonRow>((a, b) => db.from('messenger_people').select('*').eq('client_id', clientId).order('id').range(a, b));
  const changed = people
    .map((p) => ({ before: p, after: { ...p, ...score(p, suppressed, goal) } }))
    .filter(({ before, after }) => before.suggested_group !== after.suggested_group || before.suggested_reason !== after.suggested_reason || before.fit_score !== after.fit_score || before.fit_reason !== after.fit_reason)
    .map(({ after }) => after);
  await writePeople(db, changed);
  return changed.length;
}

/**
 * Rebuild a person from the source records still pointing at them: after an
 * import is deleted or a merge is undone. Hand edits and the customer's own
 * choices (closeness, flags, tags, sort) are kept. Returns false when nothing
 * is left, and the person is deleted.
 */
export async function rebuildPerson(db: SupabaseClient, clientId: string, personId: string, goal: Goal, suppressed: Set<string>): Promise<boolean> {
  const [{ data: person }, { data: recs }] = await Promise.all([
    db.from('messenger_people').select('*').eq('client_id', clientId).eq('id', personId).maybeSingle(),
    db.from('messenger_source_records').select('source, fields').eq('client_id', clientId).eq('person_id', personId).order('created_at'),
  ]);
  if (!person) return false;
  const p = person as PersonRow;
  if (!recs?.length) {
    const { error } = await db.from('messenger_people').delete().eq('client_id', clientId).eq('id', personId);
    fail('person delete', error);
    return false;
  }
  let fields: PersonFields | null = null;
  for (const r of recs as Array<{ source: SourceKind; fields: Contact }>) {
    fields = fields ? foldContact(fields, r.fields, r.source) : personFromContact(r.fields, r.source);
  }
  const f = fields!;
  // Hand edits win.
  const locked = new Set(p.edited_fields);
  if (locked.has('name')) Object.assign(f, { first_name: p.first_name, last_name: p.last_name, display_name: p.display_name });
  for (const k of ['company', 'title', 'city', 'region'] as const) if (locked.has(k)) f[k] = p[k];
  f.edited_fields = p.edited_fields;
  const row: PersonRow = { ...p, ...f };
  Object.assign(row, score(row, suppressed, goal));
  await writePeople(db, [row]);
  const { error } = await db.from('messenger_identifiers').delete().eq('client_id', clientId).eq('person_id', personId);
  fail('identifiers reset', error);
  await writeIdentifiers(db, clientId, [row]);
  return true;
}

/** Disconnecting a source or deleting an upload takes back exactly what it brought in (rule 7). */
export async function deleteImportData(db: SupabaseClient, clientId: string, where: { importId?: string; connectionId?: string }, goal: Goal): Promise<{ removed: number; kept: number }> {
  const col = where.importId ? 'import_id' : 'connection_id';
  const val = (where.importId ?? where.connectionId)!;
  const recs = await readAll<{ person_id: string }>((a, b) =>
    db.from('messenger_source_records').select('person_id').eq('client_id', clientId).eq(col, val).order('id').range(a, b),
  );
  const personIds = [...new Set(recs.map((r) => r.person_id))];
  const { error } = await db.from('messenger_source_records').delete().eq('client_id', clientId).eq(col, val);
  fail('source records delete', error);
  const suppressed = await loadSuppressed(db, clientId);
  let removed = 0;
  let kept = 0;
  for (const id of personIds) {
    if (await rebuildPerson(db, clientId, id, goal, suppressed)) kept++;
    else removed++;
  }
  return { removed, kept };
}

/** Confirm a suggested merge: b's records and identifiers move to a, then a is rebuilt. */
export async function mergePeople(db: SupabaseClient, clientId: string, keepId: string, dropId: string, goal: Goal): Promise<void> {
  const people = await loadPeople(db, clientId, [keepId, dropId]);
  const keep = people.get(keepId);
  const drop = people.get(dropId);
  if (!keep || !drop) throw new Error('Not found');
  const { error } = await db.from('messenger_source_records').update({ person_id: keepId }).eq('client_id', clientId).eq('person_id', dropId);
  fail('records move', error);
  // The customer's own marks survive the merge.
  const merged: PersonRow = {
    ...keep,
    closeness: keep.closeness ?? drop.closeness,
    flags: [...new Set([...keep.flags, ...drop.flags])],
    tags: [...new Set([...keep.tags, ...drop.tags])],
    sort_group: keep.sort_group ?? drop.sort_group,
    sorted_by: keep.sort_group ? keep.sorted_by : drop.sorted_by,
    sorted_at: keep.sort_group ? keep.sorted_at : drop.sorted_at,
    edited_fields: [...new Set([...keep.edited_fields, ...drop.edited_fields])],
  };
  await writePeople(db, [merged]);
  const del = await db.from('messenger_people').delete().eq('client_id', clientId).eq('id', dropId);
  fail('person delete', del.error);
  await rebuildPerson(db, clientId, keepId, goal, await loadSuppressed(db, clientId));
}

// ── list and filters ─────────────────────────────────────────────────────────

export interface ListFilters {
  q?: string;
  group?: Group;
  sorted?: 'yes' | 'no';
  source?: string;
  location?: string;
  work?: string;
  contactSince?: string;
  hasPhone?: boolean;
  hasEmail?: boolean;
  tag?: string;
  order?: 'fit' | 'name' | 'recent';
  page?: number;
  pageSize?: number;
}

/** Text for a PostgREST or()/ilike filter: drop the characters that have meaning there. */
export const safeTerm = (s: string) => s.replace(/[,()*%\\:"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export const LIST_COLUMNS =
  'id, display_name, first_name, last_name, company, title, city, region, phones, emails, profile_links, sources, closeness, flags, tags, last_contact_at, suggested_group, suggested_reason, fit_score, fit_reason, sort_group, sorted_at';

export async function listPeople(db: SupabaseClient, clientId: string, f: ListFilters) {
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 10), 200);
  const page = Math.max(f.page ?? 0, 0);
  let q = db.from('messenger_people').select(LIST_COLUMNS, { count: 'exact' }).eq('client_id', clientId);
  // Every either/or condition goes into ONE logic tree: and(or(..),or(..)).
  const trees: string[] = [];
  if (f.group) trees.push(`or(sort_group.eq.${f.group},and(sort_group.is.null,suggested_group.eq.${f.group}))`);
  const q1 = f.q ? safeTerm(f.q) : '';
  if (q1) trees.push(`or(display_name.ilike.*${q1}*,company.ilike.*${q1}*)`);
  const loc = f.location ? safeTerm(f.location) : '';
  if (loc) trees.push(`or(city.ilike.*${loc}*,region.ilike.*${loc}*)`);
  const work = f.work ? safeTerm(f.work) : '';
  if (work) trees.push(`or(company.ilike.*${work}*,title.ilike.*${work}*)`);
  if (trees.length) q = q.or(`and(${trees.join(',')})`);
  if (f.sorted === 'yes') q = q.not('sort_group', 'is', null);
  if (f.sorted === 'no') q = q.is('sort_group', null);
  if (f.source) q = q.contains('sources', [f.source]);
  if (f.tag) q = q.contains('tags', [f.tag]);
  if (f.hasPhone) q = q.neq('phones', '{}');
  if (f.hasEmail) q = q.neq('emails', '{}');
  if (f.contactSince) q = q.gte('last_contact_at', f.contactSince);
  if (f.order === 'name') q = q.order('display_name');
  else if (f.order === 'recent') q = q.order('last_contact_at', { ascending: false, nullsFirst: false }).order('display_name');
  else q = q.order('fit_score', { ascending: false }).order('display_name');
  const { data, error, count } = await q.range(page * pageSize, page * pageSize + pageSize - 1);
  fail('list', error);
  return { people: data ?? [], total: count ?? 0, page, pageSize };
}

/** Headline numbers: "2,140 people from 3 places", and how far sorting has got. */
export async function summary(db: SupabaseClient, clientId: string) {
  const head = (build: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => build(base()).then((r) => r.count ?? 0);
  function base() {
    return db.from('messenger_people').select('id', { count: 'exact', head: true }).eq('client_id', clientId);
  }
  const [total, unsorted, warm, cold, review, dnc, suggestions] = await Promise.all([
    head((q) => q),
    head((q) => q.is('sort_group', null)),
    ...(['warm', 'cold', 'review', 'dnc'] as const).map((g) => head((q) => q.or(`sort_group.eq.${g},and(sort_group.is.null,suggested_group.eq.${g})`))),
    db.from('messenger_merge_suggestions').select('id', { count: 'exact', head: true }).eq('client_id', clientId).eq('status', 'pending').then((r) => r.count ?? 0),
  ]);
  const sources: Record<string, number> = {};
  await Promise.all(
    (['google', 'vcf', 'csv', 'linkedin'] as const).map(async (s) => {
      sources[s] = await head((q) => q.contains('sources', [s]));
    }),
  );
  return { total, unsorted, sorted: total - unsorted, groups: { warm, cold, review, dnc }, sources, suggestions };
}
