import type { SupabaseClient } from '@supabase/supabase-js';
import { readAll } from './store';
import { peopleCsv, type ExportRow } from './export-csv';

/**
 * "Download my list" and "Delete everything" for a customer's own Messenger Lab
 * data.
 */

export async function exportPeople(db: SupabaseClient, clientId: string): Promise<{ csv: string; count: number }> {
  const cols = 'display_name, first_name, last_name, company, title, city, region, phones, emails, profile_links, sources, tags, closeness, suggested_group, sort_group, last_contact_at';
  const rows = await readAll<ExportRow>((a, b) =>
    db.from('messenger_people').select(cols).eq('client_id', clientId).order('display_name').range(a, b),
  );
  return { csv: peopleCsv(rows), count: rows.length };
}

/**
 * Deletes the list, every import and every connection (revoking Google access
 * first). Keeps the goal and on/off settings, the audit log, and the
 * do-not-contact list (phone numbers and emails only, no names), so anyone the
 * customer blocked stays blocked if they start again.
 */
export async function deleteEverything(db: SupabaseClient, clientId: string): Promise<{ people: number; imports: number; connections: number }> {
  const { data: conns, error: cErr } = await db.from('messenger_connections').select('id, token_ciphertext').eq('client_id', clientId);
  if (cErr) throw new Error(cErr.message);
  const sealed = (conns ?? []).map((c) => c.token_ciphertext).filter((t): t is string => Boolean(t));
  if (sealed.length) {
    const { revoke } = await import('./google');
    for (const t of sealed) await revoke(t);
  }

  // Identifiers, source records and merge suggestions go with their person.
  const people = await db.from('messenger_people').delete({ count: 'exact' }).eq('client_id', clientId);
  if (people.error) throw new Error(people.error.message);
  const imports = await db.from('messenger_imports').delete({ count: 'exact' }).eq('client_id', clientId);
  if (imports.error) throw new Error(imports.error.message);
  const connections = await db.from('messenger_connections').delete({ count: 'exact' }).eq('client_id', clientId);
  if (connections.error) throw new Error(connections.error.message);

  return { people: people.count ?? 0, imports: imports.count ?? 0, connections: connections.count ?? 0 };
}
