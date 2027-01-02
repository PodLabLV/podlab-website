/**
 * Messenger Lab: contact files (.vcf). What an iPhone exports from Contacts
 * (select all → Export vCard), what Android and Outlook export too. vCard 2.1,
 * 3.0 and 4.0: folded lines, "item1." groups, quoted-printable, escapes.
 * Photos and notes are dropped; we keep the minimum.
 */

import { cleanContact, emptyContact, type Contact } from './normalize';

/** Undo line folding: a line that starts with a space or tab continues the one before. */
function unfold(text: string): string[] {
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const out: string[] = [];
  for (const line of lines) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1] += line.slice(1);
    // vCard 2.1 quoted-printable soft line break: "=" at the end of a line.
    else if (out.length && /=$/.test(out[out.length - 1]) && /QUOTED-PRINTABLE/i.test(out[out.length - 1])) {
      out[out.length - 1] = out[out.length - 1].slice(0, -1) + line;
    } else out.push(line);
  }
  return out;
}

function decodeQuotedPrintable(v: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '=' && /^[0-9A-F]{2}$/i.test(v.slice(i + 1, i + 3))) {
      bytes.push(parseInt(v.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(v.charCodeAt(i) & 0xff);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return String.fromCharCode(...bytes);
  }
}

const unescape = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;:\\])/g, '$1');

/** Split on ; but not on an escaped \; */
function splitStructured(v: string): string[] {
  return v.split(/(?<!\\);/).map((p) => unescape(p).trim());
}

interface Line {
  name: string;
  params: string;
  value: string;
}

function parseLine(line: string): Line | null {
  const colon = line.search(/:(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  let value = line.slice(colon + 1);
  const [rawName, ...params] = head.split(';');
  const name = rawName.replace(/^[^.]+\./, '').toUpperCase(); // drop "item1." groups
  const p = params.join(';');
  if (/ENCODING=QUOTED-PRINTABLE|^QUOTED-PRINTABLE$/i.test(p) || /(^|;)QUOTED-PRINTABLE(;|$)/i.test(p)) value = decodeQuotedPrintable(value);
  return { name, params: p, value };
}

export function parseVcf(text: string): { contacts: Contact[]; skipped: number; cards: number } {
  const contacts: Contact[] = [];
  let skipped = 0;
  let cards = 0;
  let c: Contact | null = null;
  let fn: string | null = null;

  for (const raw of unfold(text)) {
    const line = parseLine(raw);
    if (!line) continue;
    if (line.name === 'BEGIN' && /^VCARD$/i.test(line.value.trim())) {
      c = emptyContact();
      fn = null;
      continue;
    }
    if (!c) continue;
    switch (line.name) {
      case 'END': {
        cards++;
        if (!c.firstName && !c.lastName && fn) c.fullName = fn;
        const clean = cleanContact(c);
        if (clean) contacts.push(clean);
        else skipped++;
        c = null;
        break;
      }
      case 'N': {
        const [last, first] = splitStructured(line.value);
        c.lastName = last || null;
        c.firstName = first || null;
        break;
      }
      case 'FN':
        fn = unescape(line.value).trim() || null;
        break;
      case 'ORG':
        c.company = c.company ?? (splitStructured(line.value)[0] || null);
        break;
      case 'TITLE':
        c.title = c.title ?? (unescape(line.value).trim() || null);
        break;
      case 'TEL':
        c.phones.push(line.value.replace(/^tel:/i, ''));
        break;
      case 'EMAIL':
        c.emails.push(line.value);
        break;
      case 'URL':
      case 'X-SOCIALPROFILE':
        c.profileLinks.push(line.value.replace(/^x-apple:/i, ''));
        break;
      case 'ADR': {
        // PO box; extended; street; city; region; postal code; country
        const parts = splitStructured(line.value);
        c.city = c.city ?? (parts[3] || null);
        c.region = c.region ?? (parts[4] || null);
        break;
      }
      default:
        break; // PHOTO, NOTE, BDAY and the rest: not needed.
    }
  }
  return { contacts, skipped, cards };
}
