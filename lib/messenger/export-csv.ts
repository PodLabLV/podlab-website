import { GROUP_LABELS } from './suggest';
import type { PersonRow } from './store';

/** The customer's list as a CSV they can open in Excel, Numbers or Sheets. Pure, for tests. */

const CLOSENESS: Record<string, string> = { close: 'Close', know: 'Know them', barely: 'Barely' };

export type ExportRow = Pick<
  PersonRow,
  | 'display_name' | 'first_name' | 'last_name' | 'company' | 'title' | 'city' | 'region'
  | 'phones' | 'emails' | 'profile_links' | 'sources' | 'tags' | 'closeness'
  | 'suggested_group' | 'sort_group' | 'last_contact_at'
>;

const HEADER = ['Name', 'First name', 'Last name', 'Company', 'Title', 'City', 'State', 'Phones', 'Emails', 'Profile links', 'Group', 'How well you know them', 'Tags', 'Came from', 'Last contact'];

/** Quote for CSV, and defuse cells a spreadsheet would run as a formula. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function peopleCsv(rows: ExportRow[]): string {
  const lines = [HEADER.map(csvCell).join(',')];
  for (const p of rows) {
    const group = p.sort_group ?? p.suggested_group;
    lines.push(
      [
        p.display_name, p.first_name, p.last_name, p.company, p.title, p.city, p.region,
        (p.phones ?? []).join('; '), (p.emails ?? []).join('; '), (p.profile_links ?? []).join('; '),
        group ? `${GROUP_LABELS[group]}${p.sort_group ? '' : ' (suggested)'}` : '',
        p.closeness ? CLOSENESS[p.closeness] : '',
        (p.tags ?? []).join('; '), (p.sources ?? []).join('; '),
        p.last_contact_at ? p.last_contact_at.slice(0, 10) : '',
      ].map(csvCell).join(','),
    );
  }
  // BOM so Excel opens accented names correctly.
  return '﻿' + lines.join('\r\n') + '\r\n';
}
