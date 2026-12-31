/**
 * Messenger Lab: one shape for a contact from any source, and the cleaning
 * every source goes through before it reaches the merge.
 *
 * Pure: runs in the browser (to preview an upload) and on the server (which
 * re-cleans everything, because the browser is never trusted).
 */

export type SourceKind = 'csv' | 'vcf' | 'google' | 'linkedin';

export interface Contact {
  firstName: string | null;
  lastName: string | null;
  /** Only when there is no first/last (a vCard FN, a single "Name" column). */
  fullName: string | null;
  company: string | null;
  title: string | null;
  city: string | null;
  region: string | null;
  phones: string[];
  emails: string[];
  profileLinks: string[];
  lastContactAt: string | null; // YYYY-MM-DD
  /** The provider's own id (Google resourceName), when there is one. */
  externalId: string | null;
}

export const MAX_FIELD = 200;
export const MAX_LIST = 10;

export function emptyContact(): Contact {
  return {
    firstName: null,
    lastName: null,
    fullName: null,
    company: null,
    title: null,
    city: null,
    region: null,
    phones: [],
    emails: [],
    profileLinks: [],
    lastContactAt: null,
    externalId: null,
  };
}

/** Collapse whitespace, strip control characters, cap length. Empty → null. */
export function cleanText(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, MAX_FIELD) : null;
}

/**
 * Phone → E.164. US/Canada by default: 10 digits gets +1, 11 starting with 1
 * gets +. A number written with + or 00 keeps its own country code. Anything
 * that can't be a real number (too short, too long) → null.
 */
export function normalizePhone(raw: unknown, defaultCountry = '1'): string | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  let s = String(raw).trim();
  if (!s) return null;
  // Drop an extension: "702-555-0101 x23", "ext. 4".
  s = s.replace(/\s*(?:x|ext\.?|extension|#)\s*\d+\s*$/i, '');
  const intl = s.startsWith('+') || s.startsWith('00');
  let digits = s.replace(/\D/g, '');
  if (s.startsWith('00')) digits = digits.slice(2);
  if (intl) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (defaultCountry === '1') {
    if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1') && /^[2-9]/.test(digits.slice(1))) return `+${digits}`;
    return null;
  }
  return digits.length >= 8 && digits.length <= 15 ? `+${defaultCountry}${digits}` : null;
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().toLowerCase();
  // "Name <a@b.com>" and "mailto:a@b.com"
  const angle = s.match(/<([^>]+)>/);
  if (angle) s = angle[1].trim();
  s = s.replace(/^mailto:/, '');
  return EMAIL.test(s) && s.length <= 254 ? s : null;
}

export function normalizeLink(raw: unknown): string | null {
  const s = cleanText(raw);
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/\./.test(u.hostname)) return null;
    u.hash = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Accepts ISO, US m/d/y and "12 Mar 2024" style dates. → YYYY-MM-DD or null. */
export function normalizeDate(raw: unknown): string | null {
  const s = cleanText(raw);
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (us) {
    const y = us[3].length === 2 ? `20${us[3]}` : us[3];
    return `${y}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString().slice(0, 10);
}

function uniq(list: Array<string | null>): string[] {
  const out: string[] = [];
  for (const v of list) if (v && !out.includes(v)) out.push(v);
  return out.slice(0, MAX_LIST);
}

/** Split "Jane Q. Doe" into first and last. Leaves single words as first name. */
export function splitName(full: string): { first: string | null; last: string | null } {
  const parts = full.trim().split(/\s+/);
  if (parts.length === 1) return { first: parts[0] || null, last: null };
  return { first: parts[0], last: parts.slice(1).join(' ') };
}

/**
 * Re-clean a contact from any source (including one the browser sent).
 * Returns null when nothing identifies the person: no name, phone or email.
 */
export function cleanContact(c: Partial<Contact>): Contact | null {
  const out = emptyContact();
  out.firstName = cleanText(c.firstName);
  out.lastName = cleanText(c.lastName);
  out.fullName = cleanText(c.fullName);
  if (!out.firstName && !out.lastName && out.fullName) {
    const s = splitName(out.fullName);
    out.firstName = s.first;
    out.lastName = s.last;
  }
  out.company = cleanText(c.company);
  out.title = cleanText(c.title);
  out.city = cleanText(c.city);
  out.region = cleanText(c.region);
  out.phones = uniq((Array.isArray(c.phones) ? c.phones : []).map((p) => normalizePhone(p)));
  out.emails = uniq((Array.isArray(c.emails) ? c.emails : []).map((e) => normalizeEmail(e)));
  out.profileLinks = uniq((Array.isArray(c.profileLinks) ? c.profileLinks : []).map((l) => normalizeLink(l)));
  out.lastContactAt = normalizeDate(c.lastContactAt);
  out.externalId = cleanText(c.externalId);
  const hasName = Boolean(out.firstName || out.lastName || out.fullName);
  if (!hasName && !out.phones.length && !out.emails.length && !out.profileLinks.length) return null;
  return out;
}

/** What the person is called in the list. Falls back to company, then email, then phone. */
export function displayName(c: Pick<Contact, 'firstName' | 'lastName' | 'fullName' | 'company' | 'emails' | 'phones' | 'profileLinks'>): string {
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.fullName;
  return name || c.company || c.emails[0] || c.phones[0] || c.profileLinks[0] || 'Unknown';
}

/** Lowercased, accent-free name for name-only match suggestions. */
export function nameKey(c: Pick<Contact, 'firstName' | 'lastName' | 'fullName'>): string | null {
  const full = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.fullName || '';
  const k = full
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A one-word name ("Mike") matches far too many people to suggest anything.
  return k.includes(' ') ? k : null;
}

/** Stable key for a contact: same normalized contact from the same source → same key. */
export async function contactKey(source: SourceKind, c: Contact): Promise<string> {
  if (c.externalId) return `id:${c.externalId}`;
  const basis = JSON.stringify([
    source,
    (c.firstName || '').toLowerCase(),
    (c.lastName || '').toLowerCase(),
    (c.fullName || '').toLowerCase(),
    [...c.phones].sort(),
    [...c.emails].sort(),
    [...c.profileLinks].sort(),
  ]);
  const bytes = new TextEncoder().encode(basis);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return `h:${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Facebook exports write UTF-8 text as if each byte were a latin-1 character
 * ("JosÃ©" for "José"). Re-read the characters as bytes and decode as UTF-8.
 * Only applied when every character fits in a byte; otherwise returned as is.
 */
export function fixMojibake(s: string): string {
  if (!/[À-ÿ]/.test(s) || /[^\u0000-ÿ]/.test(s)) return s;
  try {
    const bytes = Uint8Array.from(s, (ch) => ch.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
}
