/**
 * Messenger Lab: deciding who is the same person.
 *
 *  - Same phone or email → the same person, merged automatically.
 *  - …unless both have first names and they differ. That's a shared line (a
 *    front desk, a family phone, info@): kept apart and suggested instead.
 *  - Same full name only → never merged automatically; suggested for the
 *    customer to confirm.
 *  - The same contact from the same source again → skipped, which is what
 *    makes importing a file twice add nobody.
 *
 * Pure: takes what the customer already has, returns a plan. The server
 * applies it (lib/messenger/store.ts).
 */

import { nameKey, type Contact, type SourceKind } from './normalize';

export interface KnownPerson {
  id: string;
  firstName: string | null;
  lastName: string | null;
  fullName?: string | null;
  displayName: string;
}

export interface MergeIndex {
  /** "phone:+17025550101" / "email:a@b.com" → person ids. */
  byIdentifier: Map<string, string[]>;
  /** nameKey → person ids. */
  byName: Map<string, string[]>;
  people: Map<string, KnownPerson>;
  /** source|external_key already imported. */
  seenKeys: Set<string>;
}

export interface Incoming {
  key: string;
  contact: Contact;
}

export type Step =
  | { kind: 'skip'; key: string; reason: 'already imported' | 'repeated in this file' }
  | { kind: 'attach'; key: string; personId: string; contact: Contact }
  | { kind: 'create'; key: string; personId: string; contact: Contact };

export interface Suggestion {
  a: string;
  b: string;
  reason: string;
}

export interface MergePlan {
  steps: Step[];
  suggestions: Suggestion[];
  counts: { added: number; merged: number; skipped: number };
}

export function emptyIndex(): MergeIndex {
  return { byIdentifier: new Map(), byName: new Map(), people: new Map(), seenKeys: new Set() };
}

export function identifiersOf(c: Pick<Contact, 'phones' | 'emails'>): string[] {
  return [...c.phones.map((p) => `phone:${p}`), ...c.emails.map((e) => `email:${e}`)];
}

const push = (m: Map<string, string[]>, k: string, id: string) => {
  const list = m.get(k);
  if (!list) m.set(k, [id]);
  else if (!list.includes(id)) list.push(id);
};

export function addToIndex(index: MergeIndex, p: KnownPerson & { phones: string[]; emails: string[] }): void {
  index.people.set(p.id, p);
  for (const k of identifiersOf(p)) push(index.byIdentifier, k, p.id);
  const nk = nameKey({ firstName: p.firstName, lastName: p.lastName, fullName: p.fullName ?? null });
  if (nk) push(index.byName, nk, p.id);
}

const firstKey = (s: string | null | undefined) =>
  (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** Two people whose first names both exist and plainly differ are not the same person. */
export function namesConflict(a: Pick<KnownPerson, 'firstName'>, b: Pick<Contact, 'firstName'>): boolean {
  const x = firstKey(a.firstName);
  const y = firstKey(b.firstName);
  if (!x || !y) return false;
  if (x === y) return false;
  // "Jen" and "Jennifer", "Mike" and "Mike J": one is the start of the other.
  return !(x.startsWith(y) || y.startsWith(x));
}

/**
 * Plan an import. newId() makes ids for people created by this import, so the
 * plan can merge later rows into people created by earlier rows of the same file.
 */
export function planMerge(
  index: MergeIndex,
  source: SourceKind,
  incoming: Incoming[],
  newId: () => string,
): MergePlan {
  const steps: Step[] = [];
  const suggestions: Suggestion[] = [];
  const suggested = new Set<string>();
  const counts = { added: 0, merged: 0, skipped: 0 };
  const batchKeys = new Set<string>();

  const suggest = (a: string, b: string, reason: string) => {
    if (a === b) return;
    const pair = [a, b].sort().join('|');
    if (suggested.has(pair)) return;
    suggested.add(pair);
    suggestions.push({ a, b, reason });
  };

  for (const { key, contact } of incoming) {
    const seenKey = `${source}|${key}`;
    if (index.seenKeys.has(seenKey)) {
      steps.push({ kind: 'skip', key, reason: 'already imported' });
      counts.skipped++;
      continue;
    }
    if (batchKeys.has(seenKey)) {
      steps.push({ kind: 'skip', key, reason: 'repeated in this file' });
      counts.skipped++;
      continue;
    }
    batchKeys.add(seenKey);

    // Who shares a phone or email with this contact, in identifier order.
    const ids = identifiersOf(contact);
    const matches: Array<{ id: string; via: string }> = [];
    for (const ident of ids) {
      for (const id of index.byIdentifier.get(ident) ?? []) {
        if (!matches.some((m) => m.id === id)) matches.push({ id, via: ident });
      }
    }
    const compatible = matches.filter((m) => !namesConflict(index.people.get(m.id)!, contact));
    const conflicting = matches.filter((m) => namesConflict(index.people.get(m.id)!, contact));

    let personId: string;
    if (compatible.length) {
      personId = compatible[0].id;
      steps.push({ kind: 'attach', key, personId, contact });
      counts.merged++;
      // Phone matched one person and email another: probably one person, ask.
      for (const other of compatible.slice(1)) {
        suggest(personId, other.id, `Same ${other.via.split(':')[0]} as ${index.people.get(personId)!.displayName}`);
      }
    } else {
      personId = newId();
      steps.push({ kind: 'create', key, personId, contact });
      counts.added++;
    }

    const known = index.people.get(personId);
    const merged: KnownPerson & { phones: string[]; emails: string[] } = {
      id: personId,
      firstName: known?.firstName ?? contact.firstName,
      lastName: known?.lastName ?? contact.lastName,
      fullName: known?.fullName ?? contact.fullName,
      displayName:
        known?.displayName ??
        ([contact.firstName, contact.lastName].filter(Boolean).join(' ') || contact.fullName || contact.company || contact.emails[0] || contact.phones[0] || 'Unknown'),
      phones: contact.phones,
      emails: contact.emails,
    };

    for (const c of conflicting) {
      const kind = c.via.split(':')[0];
      suggest(personId, c.id, `Shares a ${kind} with ${index.people.get(c.id)!.displayName}. A shared line, or the same person?`);
    }

    // Name-only matches: suggest, never merge.
    const nk = nameKey(contact);
    if (nk) {
      for (const other of index.byName.get(nk) ?? []) {
        if (other !== personId && !matches.some((m) => m.id === other)) {
          suggest(personId, other, `Same name as ${index.people.get(other)!.displayName}, but no phone or email in common`);
        }
      }
    }
    addToIndex(index, merged);
    index.seenKeys.add(seenKey);
  }
  return { steps, suggestions, counts };
}

/** Fields of a person record the merge can fill. */
export interface PersonFields {
  first_name: string | null;
  last_name: string | null;
  display_name: string;
  company: string | null;
  title: string | null;
  city: string | null;
  region: string | null;
  phones: string[];
  emails: string[];
  profile_links: string[];
  sources: string[];
  last_contact_at: string | null;
  edited_fields: string[];
}

const MAX_KEEP = 10;
const union = (a: string[], b: string[]) => [...a, ...b.filter((v) => !a.includes(v))].slice(0, MAX_KEEP * 2);

/**
 * Fold a contact into a person. Keeps the fullest name, every phone and email,
 * and the sources. Fills empty fields only, and never touches a field the
 * customer edited by hand.
 */
export function foldContact(p: PersonFields, c: Contact, source: SourceKind): PersonFields {
  const locked = new Set(p.edited_fields);
  const out = { ...p };
  const currentName = [p.first_name, p.last_name].filter(Boolean).join(' ');
  const incomingName = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.fullName || '';
  if (!locked.has('name') && incomingName.length > currentName.length) {
    out.first_name = c.firstName ?? (c.fullName ? c.fullName.split(' ')[0] : out.first_name);
    out.last_name = c.lastName ?? out.last_name;
    out.display_name = incomingName;
  }
  for (const [field, value] of [
    ['company', c.company],
    ['title', c.title],
    ['city', c.city],
    ['region', c.region],
  ] as const) {
    if (!locked.has(field) && !out[field] && value) out[field] = value;
  }
  out.phones = union(p.phones, c.phones);
  out.emails = union(p.emails, c.emails);
  out.profile_links = union(p.profile_links, c.profileLinks);
  out.sources = union(p.sources, [source]);
  if (c.lastContactAt && (!p.last_contact_at || c.lastContactAt > p.last_contact_at)) out.last_contact_at = c.lastContactAt;
  return out;
}

export function personFromContact(c: Contact, source: SourceKind): PersonFields {
  const base: PersonFields = {
    first_name: null,
    last_name: null,
    display_name: '',
    company: null,
    title: null,
    city: null,
    region: null,
    phones: [],
    emails: [],
    profile_links: [],
    sources: [],
    last_contact_at: null,
    edited_fields: [],
  };
  const p = foldContact(base, c, source);
  if (!p.display_name) p.display_name = c.company || c.emails[0] || c.phones[0] || c.profileLinks[0] || 'Unknown';
  return p;
}
