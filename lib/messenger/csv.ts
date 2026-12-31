/**
 * Messenger Lab: spreadsheet upload. Any CSV, with the columns matched
 * automatically and shown to the customer to correct. Knows the exports that
 * come up most: Google Contacts, Outlook, LinkedIn Connections.csv and plain
 * "Name, Phone, Email" sheets.
 */

import { cleanContact, emptyContact, fixMojibake, type Contact, type SourceKind } from './normalize';

export type Field =
  | 'firstName'
  | 'lastName'
  | 'fullName'
  | 'company'
  | 'title'
  | 'city'
  | 'region'
  | 'phone'
  | 'email'
  | 'link'
  | 'lastContact'
  | 'ignore';

export const FIELD_LABELS: Record<Field, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  fullName: 'Full name',
  company: 'Company',
  title: 'Job title',
  city: 'City',
  region: 'State or region',
  phone: 'Phone',
  email: 'Email',
  link: 'Profile link',
  lastContact: 'Last contact date',
  ignore: "Don't import",
};

/** Parse CSV text (RFC 4180: quotes, doubled quotes, newlines in quotes). Detects , ; or tab. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const counts = { ',': 0, ';': 0, '\t': 0 } as Record<string, number>;
  let q = false;
  for (const ch of firstLine) {
    if (ch === '"') q = !q;
    else if (!q && ch in counts) counts[ch]++;
  }
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ',');

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Header text → field. Order matters: the more specific patterns come first. */
const RULES: Array<[RegExp, Field]> = [
  [/^(first name|given name|first|firstname|fname)$/, 'firstName'],
  [/^(last name|family name|surname|last|lastname|lname)$/, 'lastName'],
  [/^(name|full name|display name|contact name|contact)$/, 'fullName'],
  [/(e ?mail).*(value|address)?$|^email/, 'email'],
  [/(phone|mobile|cell|tel)\b/, 'phone'],
  [/^(company|organization|organisation|organization name|organization 1 name|business|employer)$/, 'company'],
  [/^(title|job title|position|role|organization title|organization 1 title)$/, 'title'],
  [/city$/, 'city'],
  [/(region|state|province)$/, 'region'],
  [/^(url|profile url|profile|linkedin|linkedin url|website|instagram|facebook)$/, 'link'],
  [/(last contact|last contacted|last message)/, 'lastContact'],
];

export function guessField(header: string): Field {
  const h = norm(header);
  if (!h) return 'ignore';
  // Google CSV carries a "type" and "label" column next to every value: skip those.
  if (/ (type|label)$/.test(h)) return 'ignore';
  for (const [re, f] of RULES) if (re.test(h)) return f;
  return 'ignore';
}

export interface CsvPlan {
  headerRow: number;
  headers: string[];
  mapping: Field[];
  rows: string[][];
  /** 'linkedin' when this is LinkedIn's Connections.csv, otherwise 'csv'. */
  source: SourceKind;
  /** Plain-words reasons the file can't be used as is, if any. */
  problems: string[];
}

/**
 * Find the header row (LinkedIn puts notes above it), guess each column, and
 * say plainly if the file doesn't look like a contact list.
 */
export function planCsv(text: string): CsvPlan {
  const all = parseCsv(text);
  let headerRow = 0;
  let best = -1;
  for (let i = 0; i < Math.min(all.length, 20); i++) {
    const hits = all[i].map(guessField).filter((f) => f !== 'ignore').length;
    if (hits > best) {
      best = hits;
      headerRow = i;
    }
  }
  const headers = (all[headerRow] ?? []).map((h) => h.trim());
  const mapping = headers.map(guessField);
  // Two "Name"-ish columns that both guessed fullName: keep the first.
  let seenFull = false;
  mapping.forEach((f, i) => {
    if (f === 'fullName') {
      if (seenFull || mapping.includes('firstName')) mapping[i] = 'ignore';
      seenFull = true;
    }
  });
  const hset = new Set(headers.map(norm));
  // Outlook's "Title" is Mr./Ms.; its job title is "Job Title".
  if (hset.has('job title')) headers.forEach((h, i) => { if (norm(h) === 'title') mapping[i] = 'ignore'; });
  const source: SourceKind = hset.has('url') && hset.has('connected on') && hset.has('first name') ? 'linkedin' : 'csv';
  const problems: string[] = [];
  if (!all.length) problems.push('The file is empty.');
  else if (!mapping.some((f) => ['firstName', 'lastName', 'fullName', 'phone', 'email'].includes(f)))
    problems.push("We couldn't find a name, phone or email column. Match the columns below, or check this is a contact list.");
  return { headerRow, headers, mapping, rows: all.slice(headerRow + 1), source, problems };
}

/** Google's CSV packs several values into one cell with " ::: ". */
const multi = (v: string) => v.split(/\s*:::\s*|\s*;\s*|\n/).map((s) => s.trim()).filter(Boolean);

/** Rows → contacts with the customer's mapping. Rows with nothing usable are counted, not kept. */
export function csvContacts(plan: Pick<CsvPlan, 'rows' | 'mapping'>): { contacts: Contact[]; skipped: number } {
  const contacts: Contact[] = [];
  let skipped = 0;
  for (const row of plan.rows) {
    const c = emptyContact();
    plan.mapping.forEach((field, i) => {
      const raw = fixMojibake((row[i] ?? '').trim());
      if (!raw) return;
      switch (field) {
        case 'phone':
          c.phones.push(...multi(raw));
          break;
        case 'email':
          c.emails.push(...multi(raw));
          break;
        case 'link':
          c.profileLinks.push(raw);
          break;
        case 'lastContact':
          c.lastContactAt = c.lastContactAt ?? raw;
          break;
        case 'ignore':
          break;
        default:
          if (!c[field]) c[field] = raw;
      }
    });
    const clean = cleanContact(c);
    if (clean) contacts.push(clean);
    else skipped++;
  }
  return { contacts, skipped };
}
