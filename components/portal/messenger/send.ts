import type { Contact, SourceKind } from '@/lib/messenger/normalize';

/** Contacts per request. The import route takes up to 1,000. */
export const IMPORT_BATCH = 1000;

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

/**
 * Send contacts through the import route in order: start, batches, finish.
 * Shared by file uploads and the Android contact picker, so both are cleaned
 * and merged the same way on the server.
 */
export async function sendContacts(
  api: Api,
  s: { source: SourceKind; label: string; contacts: Contact[]; rows: number; skipped: number },
  onProgress?: (done: number, total: number) => void,
): Promise<{ added: number; merged: number; skipped: number }> {
  const total = s.contacts.length;
  onProgress?.(0, total);
  const { importId } = await api<{ importId: string }>('/imports', { method: 'POST', body: JSON.stringify({ action: 'start', source: s.source, label: s.label }) });
  for (let i = 0; i < total; i += IMPORT_BATCH) {
    await api('/imports', { method: 'POST', body: JSON.stringify({ action: 'batch', importId, contacts: s.contacts.slice(i, i + IMPORT_BATCH) }) });
    onProgress?.(Math.min(i + IMPORT_BATCH, total), total);
  }
  return api<{ added: number; merged: number; skipped: number }>('/imports', {
    method: 'POST',
    body: JSON.stringify({ action: 'finish', importId, rowsRead: s.rows, skipped: s.skipped }),
  });
}
