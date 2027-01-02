/**
 * Messenger Lab: the Android contact picker (navigator.contacts.select).
 *
 * Chrome on Android hands back { name: string[], email: string[], tel: string[] }
 * for each person picked. This turns that into the same Contact shape a file
 * upload makes, so it goes through the same import route. Pure.
 */

import { cleanContact, type Contact } from './normalize';

export interface PickedContact {
  name?: unknown;
  email?: unknown;
  tel?: unknown;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Picker results → contacts. Anyone with no name, phone or email is counted as skipped. */
export function pickerContacts(picked: readonly PickedContact[]): { contacts: Contact[]; skipped: number } {
  const contacts: Contact[] = [];
  let skipped = 0;
  for (const p of picked) {
    if (!p || typeof p !== 'object') {
      skipped++;
      continue;
    }
    const c = cleanContact({
      fullName: strings(p.name).find((n) => n.trim()) ?? null,
      phones: strings(p.tel),
      emails: strings(p.email),
    });
    if (c) contacts.push(c);
    else skipped++;
  }
  return { contacts, skipped };
}

/** Feature check for the picker. Only Chrome on Android has it today. */
export function hasContactPicker(nav: unknown, win: unknown): boolean {
  return Boolean(nav && typeof nav === 'object' && 'contacts' in nav && win && typeof win === 'object' && 'ContactsManager' in win);
}
