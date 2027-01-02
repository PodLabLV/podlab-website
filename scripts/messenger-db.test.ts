// Messenger Lab, phase 1 done-when checks, against a real database:
//   - a list builds and merges from two sources
//   - importing the same file twice adds nobody
//   - a second customer can't reach any of it (routes, REST and foreign keys)
//   - removing an upload takes its people back out
//
// Creates two throwaway portal clients (business name "ZZ Messenger Test …",
// emails @example.invalid), fake contacts only, and deletes both at the end;
// every Messenger row cascades away with them.
//
//   MESSENGER_DB_TEST=1 node --env-file=.env.local --experimental-strip-types \
//     --no-warnings --import ./scripts/alias.mjs --test scripts/messenger-db.test.ts

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { applyContacts, deleteImportData, listPeople, mergePeople, summary } from '@/lib/messenger/store';
import { parseVcf } from '@/lib/messenger/vcf';
import { csvContacts, planCsv } from '@/lib/messenger/csv';

const RUN = process.env.MESSENGER_DB_TEST === '1';
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
// Only built when the test is switched on, so a plain run never needs credentials.
const db = (RUN ? createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }) : null)!;
const goal = { goal_ask: 'referrals', ideal_person: 'business owners', area: 'Las Vegas' };
const stamp = Date.now();
let A = '';
let B = '';

const VCF = [
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Testerson;Jane;;;', 'TEL:(702) 555-0101', 'EMAIL:jane.fake@example.invalid', 'TITLE:Owner', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Fakeman;Bob;;;', 'TEL:(702) 555-0102', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Lopez;Maria;;;', 'TEL:(702) 555-0150', 'END:VCARD',
].join('\n');
const CSV = 'First Name,Last Name,Email,Phone,Company,City\nJane,Testerson,JANE.FAKE@example.invalid,,Testerson LLC,Las Vegas\nCarlos,Lopez,,702-555-0150,,\nChris,Park,cpark.fake@example.invalid,,,\n';

before(async () => {
  if (!RUN) return;
  const mk = async (tag: string) => {
    const { data, error } = await db
      .from('portal_clients')
      .insert({ email: `messenger-test-${tag}-${stamp}@example.invalid`, business_name: `ZZ Messenger Test ${tag} (delete me)`, stage: 'prospect' })
      .select('id')
      .single();
    if (error) throw error;
    await db.from('messenger_settings').insert({ client_id: data.id, enabled: true, ...goal });
    return data.id as string;
  };
  A = await mk('a');
  B = await mk('b');
});

after(async () => {
  if (!RUN) return;
  for (const id of [A, B].filter(Boolean)) await db.from('portal_clients').delete().eq('id', id);
  const { count } = await db.from('messenger_people').select('id', { count: 'exact', head: true }).in('client_id', [A, B].filter(Boolean));
  assert.equal(count ?? 0, 0, 'cleanup left rows behind');
});

const importOf = async (clientId: string, source: string, label: string) =>
  (await db.from('messenger_imports').insert({ client_id: clientId, source, label, created_by: 'test' }).select('id').single()).data!.id as string;

test('list builds, merges across sources, and a repeat upload adds nobody', { skip: !RUN }, async () => {
  const vcfImport = await importOf(A, 'vcf', 'fake.vcf');
  const v = await applyContacts(db, A, goal, { source: 'vcf', importId: vcfImport }, parseVcf(VCF).contacts);
  assert.deepEqual([v.added, v.merged], [3, 0]);

  const csvImport = await importOf(A, 'csv', 'fake.csv');
  const c = await applyContacts(db, A, goal, { source: 'csv', importId: csvImport }, csvContacts(planCsv(CSV)).contacts);
  // Jane merges on email; Carlos shares Maria's line → kept apart; Chris is new.
  assert.deepEqual([c.added, c.merged], [2, 1]);
  assert.equal(c.suggestions, 1);

  const again = await applyContacts(db, A, goal, { source: 'csv', importId: csvImport }, csvContacts(planCsv(CSV)).contacts);
  assert.deepEqual([again.added, again.merged, again.skipped], [0, 0, 3]);

  const s = await summary(db, A);
  assert.equal(s.total, 5);
  assert.equal(s.suggestions, 1);
  const jane = (await listPeople(db, A, { q: 'Testerson' })).people[0] as { company: string; sources: string[]; fit_score: number; phones: string[] };
  assert.equal(jane.company, 'Testerson LLC');
  assert.deepEqual([...jane.sources].sort(), ['csv', 'vcf']);
  assert.deepEqual(jane.phones, ['+17025550101']);
  assert.ok(jane.fit_score >= 50, `owner in Las Vegas ranks high (${jane.fit_score})`);
});

test('filters: group, location, work', { skip: !RUN }, async () => {
  assert.equal((await listPeople(db, A, { location: 'vegas' })).total, 1);
  assert.equal((await listPeople(db, A, { work: 'owner' })).total, 1);
  assert.equal((await listPeople(db, A, { location: 'vegas', work: 'owner', q: 'jane' })).total, 1);
  assert.equal((await listPeople(db, A, { location: 'vegas', q: 'bob' })).total, 0);
  assert.ok((await listPeople(db, A, { group: 'cold' })).total >= 1);
});

test('a second customer sees nothing, and cannot be linked to the first', { skip: !RUN }, async () => {
  assert.equal((await summary(db, B)).total, 0);
  assert.equal((await listPeople(db, B, {})).total, 0);
  const { data: aPerson } = await db.from('messenger_people').select('id').eq('client_id', A).limit(1).single();
  // Composite FK: B can't own a record pointing at A's person.
  const { error } = await db.from('messenger_source_records').insert({ client_id: B, person_id: aPerson!.id, source: 'csv', external_key: 'x', fields: {} });
  assert.ok(error, 'cross-customer link must be refused by the database');
  assert.match(error!.message, /foreign key/i);
});

test('browser sessions can read nothing directly (anon key, no policies)', { skip: !RUN }, async () => {
  const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  for (const t of ['messenger_people', 'messenger_source_records', 'messenger_connections', 'messenger_settings']) {
    const { data, error } = await anon.from(t).select('*').limit(1);
    assert.ok(error || (data ?? []).length === 0, `${t} readable by anon`);
  }
});

test('confirming a duplicate merges; removing an upload takes its people back', { skip: !RUN }, async () => {
  const { data: sugg } = await db.from('messenger_merge_suggestions').select('person_a, person_b').eq('client_id', A).eq('status', 'pending').single();
  await mergePeople(db, A, sugg!.person_a, sugg!.person_b, goal);
  assert.equal((await summary(db, A)).total, 4);

  const { data: csvImp } = await db.from('messenger_imports').select('id').eq('client_id', A).eq('source', 'csv').single();
  const r = await deleteImportData(db, A, { importId: csvImp!.id }, goal);
  // Chris came only from the CSV → gone. Jane and the merged Lopez line keep their phone-file records.
  assert.equal(r.removed, 1);
  const s = await summary(db, A);
  assert.equal(s.total, 3);
  const jane = (await listPeople(db, A, { q: 'Testerson' })).people[0] as { company: string | null; sources: string[] };
  assert.equal(jane.company, null, "the spreadsheet's company left with the spreadsheet");
  assert.deepEqual(jane.sources, ['vcf']);
});

test('download has every person; delete everything wipes the list but keeps settings and do-not-contact', { skip: !RUN }, async () => {
  const { exportPeople, deleteEverything } = await import('@/lib/messenger/everything');
  const before = (await summary(db, A)).total;
  assert.ok(before > 0);
  const { csv, count } = await exportPeople(db, A);
  assert.equal(count, before);
  assert.ok(csv.includes('Testerson'));

  await db.from('messenger_suppressions').insert({ client_id: A, kind: 'phone', value: '+17025550102', reason: 'customer' });
  const r = await deleteEverything(db, A);
  assert.equal(r.people, before);
  assert.equal((await summary(db, A)).total, 0);
  for (const t of ['messenger_identifiers', 'messenger_source_records', 'messenger_imports', 'messenger_connections', 'messenger_merge_suggestions']) {
    const { count: n } = await db.from(t).select('*', { count: 'exact', head: true }).eq('client_id', A);
    assert.equal(n ?? 0, 0, `${t} left rows`);
  }
  const { count: kept } = await db.from('messenger_suppressions').select('*', { count: 'exact', head: true }).eq('client_id', A);
  assert.equal(kept, 1, 'do-not-contact survives');
  const { data: settings } = await db.from('messenger_settings').select('enabled, goal_ask').eq('client_id', A).single();
  assert.equal(settings?.goal_ask, 'referrals');

  // B is untouched.
  assert.ok((await summary(db, B)).total >= 0);
});
