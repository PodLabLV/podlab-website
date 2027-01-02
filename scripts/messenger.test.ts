// Messenger Lab, phase 1: parsing, cleaning, merging and grouping.
// Fake contacts only.
//
//   npm run test:messenger

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanContact, contactKey, fixMojibake, normalizeEmail, normalizePhone, type Contact } from '@/lib/messenger/normalize';
import { csvContacts, parseCsv, planCsv } from '@/lib/messenger/csv';
import { parseVcf } from '@/lib/messenger/vcf';
import { emptyIndex, foldContact, personFromContact, planMerge, type Incoming } from '@/lib/messenger/merge';
import { fitScore, greetingProblem, suggestGroup, type PersonForRules } from '@/lib/messenger/suggest';
import { hasContactPicker, pickerContacts } from '@/lib/messenger/picker';
import { approvalBatches, shortReason } from '@/lib/messenger/approve';
import { safePortalNext, smsHref } from '@/lib/portal-next';

// ── cleaning ────────────────────────────────────────────────────────────────

test('phones become E.164; junk becomes null', () => {
  assert.equal(normalizePhone('(702) 555-0101'), '+17025550101');
  assert.equal(normalizePhone('1-702-555-0101'), '+17025550101');
  assert.equal(normalizePhone('702.555.0101 x23'), '+17025550101');
  assert.equal(normalizePhone('+44 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('0044 20 7946 0958'), '+442079460958');
  assert.equal(normalizePhone('555-0101'), null);
  assert.equal(normalizePhone('012-555-0101'), null);
  assert.equal(normalizePhone(''), null);
});

test('emails are lowercased and unwrapped', () => {
  assert.equal(normalizeEmail(' Jane.Doe@Example.COM '), 'jane.doe@example.com');
  assert.equal(normalizeEmail('Jane <jane@example.com>'), 'jane@example.com');
  assert.equal(normalizeEmail('mailto:jane@example.com'), 'jane@example.com');
  assert.equal(normalizeEmail('not an email'), null);
});

test('a contact with nothing to identify them is dropped', () => {
  assert.equal(cleanContact({ company: 'Acme', phones: ['123'] }), null);
  assert.ok(cleanContact({ fullName: 'Jane Doe' }));
});

test('Facebook mojibake is repaired, normal text untouched', () => {
  assert.equal(fixMojibake('JosÃ© MartÃ­nez'), 'José Martínez');
  assert.equal(fixMojibake('José'), 'José');
  assert.equal(fixMojibake('Plain'), 'Plain');
});

test('contactKey is stable and source-specific', async () => {
  const c = cleanContact({ firstName: 'Jane', lastName: 'Doe', phones: ['702-555-0101'] })!;
  const c2 = cleanContact({ firstName: 'Jane', lastName: 'Doe', phones: ['(702) 555 0101'] })!;
  assert.equal(await contactKey('csv', c), await contactKey('csv', c2));
  assert.notEqual(await contactKey('csv', c), await contactKey('vcf', c));
});

// ── CSV ─────────────────────────────────────────────────────────────────────

test('CSV parser handles quotes, commas and newlines inside cells', () => {
  const rows = parseCsv('Name,Note\r\n"Doe, Jane","line one\nline two"\r\n"Say ""hi""",x\n');
  assert.deepEqual(rows, [['Name', 'Note'], ['Doe, Jane', 'line one\nline two'], ['Say "hi"', 'x']]);
});

test('Google Contacts export: columns matched, ::: values split, type columns ignored', () => {
  const csv = [
    'First Name,Middle Name,Last Name,Organization Name,Organization Title,E-mail 1 - Label,E-mail 1 - Value,Phone 1 - Label,Phone 1 - Value,Address 1 - City,Address 1 - Region',
    'Jane,,Doe,Doe Realty,Realtor,* Home,jane@example.com,Mobile,702-555-0101 ::: 702-555-0102,Las Vegas,NV',
  ].join('\n');
  const plan = planCsv(csv);
  assert.equal(plan.source, 'csv');
  assert.deepEqual(plan.problems, []);
  const { contacts } = csvContacts(plan);
  assert.equal(contacts.length, 1);
  assert.deepEqual(contacts[0].phones, ['+17025550101', '+17025550102']);
  assert.equal(contacts[0].company, 'Doe Realty');
  assert.equal(contacts[0].title, 'Realtor');
  assert.equal(contacts[0].city, 'Las Vegas');
});

test('LinkedIn Connections.csv: notes above the header are skipped, source detected', () => {
  const csv = [
    'Notes:',
    '"When exporting your connection data, you may notice that some of the email addresses are missing."',
    '',
    'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
    'Sam,Lee,https://www.linkedin.com/in/samlee-fake,,,,20 Dec 2026',
  ].join('\n');
  const plan = planCsv(csv);
  assert.equal(plan.source, 'linkedin');
  assert.equal(plan.headers[0], 'First Name');
  const { contacts } = csvContacts(plan);
  assert.equal(contacts[0].profileLinks[0], 'https://www.linkedin.com/in/samlee-fake');
  assert.equal(contacts[0].lastContactAt, null, 'connected date is not a last-contact date');
});

test('Outlook "Title" (Mr./Ms.) is not taken as a job title', () => {
  const plan = planCsv('Title,First Name,Last Name,Job Title,E-mail Address\nMs.,Ana,Ruiz,Broker,ana@example.com');
  const { contacts } = csvContacts(plan);
  assert.equal(contacts[0].title, 'Broker');
});

test('a file that is not a contact list says so plainly', () => {
  const plan = planCsv('Date,Amount,Memo\n2026-01-01,40,Coffee');
  assert.equal(plan.problems.length, 1);
});

test('20,000 rows parse quickly', () => {
  const lines = ['Name,Phone'];
  for (let i = 0; i < 20000; i++) lines.push(`Person ${i} Test,702-555-${String(i % 10000).padStart(4, '0')}`);
  const t = Date.now();
  const { contacts } = csvContacts(planCsv(lines.join('\n')));
  assert.equal(contacts.length, 20000);
  assert.ok(Date.now() - t < 3000);
});

// ── vCard ───────────────────────────────────────────────────────────────────

test('iPhone vCard: N/FN, item groups, folded lines, quoted-printable, ADR', () => {
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Doe;Jane;;;',
    'FN:Jane Doe',
    'ORG:Doe Realty;',
    'TITLE:Broker',
    'item1.TEL;type=pref:(702) 555-0101',
    'TEL;type=CELL:+1 702 555 0103',
    'EMAIL;type=INTERNET:jane@exam',
    ' ple.com',
    'ADR;type=HOME:;;1 Main St;Las Vegas;NV;89101;USA',
    'PHOTO;ENCODING=b:AAAA',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:2.1',
    'N;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Mart=C3=ADnez;Jos=C3=A9;;;',
    'TEL;CELL:7025550104',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN:Only A Name',
    'END:VCARD',
    'BEGIN:VCARD',
    'VERSION:3.0',
    'NOTE:nothing useful',
    'END:VCARD',
  ].join('\r\n');
  const { contacts, skipped, cards } = parseVcf(vcf);
  assert.equal(cards, 4);
  assert.equal(skipped, 1);
  assert.equal(contacts.length, 3);
  const [jane, jose, only] = contacts;
  assert.equal(jane.firstName, 'Jane');
  assert.deepEqual(jane.phones, ['+17025550101', '+17025550103']);
  assert.deepEqual(jane.emails, ['jane@example.com']);
  assert.equal(jane.city, 'Las Vegas');
  assert.equal(jane.company, 'Doe Realty');
  assert.equal(jose.firstName, 'José');
  assert.equal(jose.lastName, 'Martínez');
  assert.equal(only.firstName, 'Only');
  assert.equal(only.lastName, 'A Name');
});

// ── merging ─────────────────────────────────────────────────────────────────

const C = (p: Partial<Contact>) => cleanContact(p)!;
let n = 0;
const newId = () => `p${++n}`;
const items = async (list: Contact[], source: 'csv' | 'vcf' = 'csv'): Promise<Incoming[]> =>
  Promise.all(list.map(async (contact) => ({ key: await contactKey(source, contact), contact })));

test('same phone or email merges; same file twice adds nobody', async () => {
  const idx = emptyIndex();
  const file = [
    C({ firstName: 'Jane', lastName: 'Doe', phones: ['702-555-0101'] }),
    C({ firstName: 'Jane', emails: ['jane@example.com'], phones: ['7025550101'] }),
    C({ firstName: 'Bob', lastName: 'Ray', emails: ['bob@example.com'] }),
  ];
  const first = planMerge(idx, 'csv', await items(file), newId);
  assert.deepEqual(first.counts, { added: 2, merged: 1, skipped: 0 });
  const again = planMerge(idx, 'csv', await items(file), newId);
  assert.deepEqual(again.counts, { added: 0, merged: 0, skipped: 3 });
});

test('the same person from a second source merges on email', async () => {
  const idx = emptyIndex();
  planMerge(idx, 'csv', await items([C({ firstName: 'Ana', lastName: 'Ruiz', emails: ['ana@example.com'] })]), newId);
  const v = planMerge(idx, 'vcf', await items([C({ firstName: 'Ana', phones: ['702-555-0109'], emails: ['ANA@example.com'] })], 'vcf'), newId);
  assert.deepEqual(v.counts, { added: 0, merged: 1, skipped: 0 });
});

test('a shared line with different first names is NOT merged, only suggested', async () => {
  const idx = emptyIndex();
  const plan = planMerge(
    idx,
    'csv',
    await items([
      C({ firstName: 'Maria', lastName: 'Lopez', phones: ['702-555-0150'] }),
      C({ firstName: 'Carlos', lastName: 'Lopez', phones: ['702-555-0150'] }),
    ]),
    newId,
  );
  assert.deepEqual(plan.counts, { added: 2, merged: 0, skipped: 0 });
  assert.equal(plan.suggestions.length, 1);
  assert.match(plan.suggestions[0].reason, /shared line/);
});

test('nicknames are not a conflict: Jen and Jennifer merge on phone', async () => {
  const idx = emptyIndex();
  const plan = planMerge(
    idx,
    'csv',
    await items([C({ firstName: 'Jennifer', lastName: 'Kim', phones: ['702-555-0160'] }), C({ firstName: 'Jen', phones: ['702-555-0160'] })]),
    newId,
  );
  assert.equal(plan.counts.merged, 1);
});

test('a name-only match is suggested, never merged', async () => {
  const idx = emptyIndex();
  const plan = planMerge(
    idx,
    'csv',
    await items([C({ firstName: 'Chris', lastName: 'Park', phones: ['702-555-0170'] }), C({ firstName: 'Chris', lastName: 'Park', emails: ['cpark@example.com'] })]),
    newId,
  );
  assert.deepEqual(plan.counts, { added: 2, merged: 0, skipped: 0 });
  assert.match(plan.suggestions[0].reason, /Same name/);
});

test('folding keeps the fullest name, every phone, and never overwrites an edited field', () => {
  const p = personFromContact(C({ firstName: 'Jen', phones: ['702-555-0160'], company: 'Old Co' }), 'csv');
  p.edited_fields = ['company'];
  const f = foldContact(p, C({ firstName: 'Jennifer', lastName: 'Kim', phones: ['702-555-0161'], company: 'New Co', title: 'Owner' }), 'vcf');
  assert.equal(f.display_name, 'Jennifer Kim');
  assert.deepEqual(f.phones, ['+17025550160', '+17025550161']);
  assert.equal(f.company, 'Old Co');
  assert.equal(f.title, 'Owner');
  assert.deepEqual(f.sources, ['csv', 'vcf']);
});

// ── grouping ────────────────────────────────────────────────────────────────

const person = (p: Partial<PersonForRules>): PersonForRules => ({
  display_name: 'Jane Doe',
  first_name: 'Jane',
  last_name: 'Doe',
  company: null,
  title: null,
  city: null,
  region: null,
  phones: ['+17025550101'],
  emails: [],
  profile_links: [],
  closeness: null,
  flags: [],
  last_contact_at: null,
  ...p,
});
const NOW = new Date('2026-12-31T12:00:00Z');

test('greeting problems: business, handle, initials, all caps', () => {
  assert.match(greetingProblem({ first_name: 'Reform', last_name: 'Realty Group', display_name: 'Reform Realty Group' })!, /business/);
  assert.match(greetingProblem({ first_name: '@jdoe', last_name: null, display_name: '@jdoe' })!, /handle/);
  assert.match(greetingProblem({ first_name: 'JD', last_name: null, display_name: 'JD' })!, /initials/);
  assert.match(greetingProblem({ first_name: 'MICHAEL', last_name: 'SMITH', display_name: 'MICHAEL SMITH' })!, /all caps/);
  assert.equal(greetingProblem({ first_name: 'Jane', last_name: 'Doe', display_name: 'Jane Doe' }), null);
});

test('groups come with reasons', () => {
  assert.equal(suggestGroup(person({}), true, NOW).group, 'dnc');
  assert.equal(suggestGroup(person({ phones: [] }), false, NOW).group, 'review');
  assert.deepEqual(suggestGroup(person({ flags: ['client'] }), false, NOW), { group: 'warm', reason: 'You marked them as client' });
  assert.equal(suggestGroup(person({ last_contact_at: '2026-06-01' }), false, NOW).group, 'warm');
  assert.equal(suggestGroup(person({ last_contact_at: '2023-06-01' }), false, NOW).group, 'cold');
  assert.equal(suggestGroup(person({ closeness: 'barely', flags: [] }), false, NOW).group, 'cold');
  assert.equal(suggestGroup(person({}), false, NOW).reason, 'In your contacts, with no sign of recent contact');
});

test('fit is separate from warmth, and area codes are only a hint', () => {
  const goal = { goal_ask: 'referrals', ideal_person: 'local business owners', area: 'Las Vegas' };
  const owner = fitScore(person({ title: 'Owner', city: 'Las Vegas', region: 'NV' }), 'cold', goal);
  const friend = fitScore(person({ phones: ['+13105550101'] }), 'warm', goal);
  assert.ok(owner.score > friend.score, `${owner.score} > ${friend.score}`);
  assert.match(owner.reason, /owner/);
  const hint = fitScore(person({}), 'cold', goal);
  assert.match(hint.reason, /hint/);
  assert.equal(fitScore(person({}), 'dnc', goal).score, 0);
  assert.match(fitScore(person({}), 'cold', { goal_ask: null, ideal_person: null, area: null }).reason, /Set your goal/);
});

// ── setup flow: picker, approve, setup link ────────────────────────────────

test('Android picker results become clean contacts; empties are skipped', () => {
  const r = pickerContacts([
    { name: ['Jane Doe'], tel: ['(702) 555-0101'], email: ['Jane@Example.com'] },
    { name: [''], tel: [], email: [] },
    { name: [], tel: ['702 555 0102'], email: [] },
    { name: ['Bob'], tel: ['123'], email: ['nope'] },
    { name: 'not an array' as unknown, tel: [42] as unknown, email: null },
  ]);
  assert.equal(r.contacts.length, 3);
  assert.equal(r.skipped, 2);
  assert.equal(r.contacts[0].firstName, 'Jane');
  assert.equal(r.contacts[0].lastName, 'Doe');
  assert.deepEqual(r.contacts[0].phones, ['+17025550101']);
  assert.deepEqual(r.contacts[0].emails, ['jane@example.com']);
  assert.deepEqual(r.contacts[1].phones, ['+17025550102']);
  assert.equal(r.contacts[2].firstName, 'Bob');
  assert.deepEqual(r.contacts[2].phones, []);
});

test('contact picker is detected only when both pieces exist', () => {
  assert.equal(hasContactPicker({ contacts: {} }, { ContactsManager: function () {} }), true);
  assert.equal(hasContactPicker({}, { ContactsManager: function () {} }), false);
  assert.equal(hasContactPicker({ contacts: {} }, {}), false);
  assert.equal(hasContactPicker(undefined, undefined), false);
});

test('one-tap approve groups ticked people, max 100 per call', () => {
  const people = [
    ...Array.from({ length: 150 }, (_, i) => ({ id: `w${i}`, suggested_group: 'warm' as const })),
    { id: 'c1', suggested_group: 'cold' as const },
    { id: 'c2', suggested_group: 'cold' as const },
  ];
  const b = approvalBatches(people, new Set(['c2', 'w0']));
  assert.deepEqual(b.map((x) => [x.group, x.ids.length]), [['warm', 100], ['warm', 49], ['cold', 1]]);
  assert.ok(!b.flatMap((x) => x.ids).includes('c2'));
  assert.deepEqual(approvalBatches([], new Set()), []);
});

test('the reason line prefers why they fit, else why they got their group', () => {
  assert.equal(shortReason({ fit_reason: 'knows you · in Las Vegas, NV', suggested_reason: 'x' }), 'Knows you · in Las Vegas, NV');
  assert.equal(shortReason({ fit_reason: 'Set your goal to rank people by fit', suggested_reason: 'You said you know them' }), 'You said you know them');
  assert.equal(shortReason({ fit_reason: 'Nothing yet ties them to your goal', suggested_reason: 'In your contacts, with no sign of recent contact' }), 'In your contacts, with no sign of recent contact');
});

test('setup links only send people to same-site /portal/ pages', () => {
  assert.equal(safePortalNext('/portal/messenger/setup'), '/portal/messenger/setup');
  assert.equal(safePortalNext('/portal/messenger/setup?x=1'), '/portal/messenger/setup?x=1');
  for (const bad of [
    'https://evil.com/portal/',
    '//evil.com/portal/',
    '/\\evil.com',
    '\\\\evil.com',
    'javascript:alert(1)',
    '/portal/../login',
    '/portal',
    '/login',
    '/portal/%0a',
    '/portal/\nx',
    ' /portal/x',
    '',
    null,
    42,
    `/portal/${'a'.repeat(300)}`,
  ]) {
    const got = safePortalNext(bad);
    assert.ok(got === null || got.startsWith('/portal/'), `unsafe: ${String(bad)} → ${got}`);
    assert.ok(got === null || !/^\/\//.test(got));
  }
  assert.equal(safePortalNext('/portal/../login'), null);
  assert.equal(safePortalNext('//evil.com/portal/'), null);
  assert.equal(safePortalNext('/portal'), null);
});

test('sms links prefill the message for iPhone and Android', () => {
  assert.equal(smsHref('+1 (702) 555-0101', 'Hi Jane, tap: https://x.y/a?b=1&c=2'), 'sms:+17025550101?&body=Hi%20Jane%2C%20tap%3A%20https%3A%2F%2Fx.y%2Fa%3Fb%3D1%26c%3D2');
  assert.equal(smsHref(null, 'Hi'), 'sms:?&body=Hi');
});

test('list download: quotes, defuses formulas, marks suggested groups', async () => {
  const { csvCell, peopleCsv } = await import('@/lib/messenger/export-csv');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+1 702'), "'+1 702");
  assert.equal(csvCell('Smith, Jane'), '"Smith, Jane"');
  assert.equal(csvCell(null), '');
  const out = peopleCsv([
    { display_name: 'Jane Smith', first_name: 'Jane', last_name: 'Smith', company: 'Acme', title: null, city: 'Las Vegas', region: 'NV', phones: ['+17025550101'], emails: ['jane@example.com'], profile_links: [], sources: ['vcf', 'csv'], tags: [], closeness: 'close', suggested_group: 'warm', sort_group: null, last_contact_at: '2026-10-21T00:00:00Z' },
    { display_name: 'Bob', first_name: 'Bob', last_name: null, company: null, title: null, city: null, region: null, phones: [], emails: [], profile_links: [], sources: ['csv'], tags: ['golf'], closeness: null, suggested_group: 'review', sort_group: 'dnc', last_contact_at: null },
  ]);
  const lines = out.replace('﻿', '').trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith('Name,First name'));
  assert.ok(lines[1].includes("'+17025550101") && lines[1].includes('Warm (suggested)') && lines[1].includes('Close') && lines[1].includes('2026-10-21'));
  assert.ok(lines[2].includes('Do not contact') && !lines[2].includes('(suggested)'));
});
