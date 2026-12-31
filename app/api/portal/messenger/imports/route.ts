import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { applyContacts, deleteImportData } from '@/lib/messenger/store';
import { cleanText, type Contact } from '@/lib/messenger/normalize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * File uploads. The browser reads the file (so a 20,000-row sheet never hits
 * the 4.5 MB request limit) and sends contacts in batches; the server cleans
 * every one again.
 *
 * POST { action: 'start', source: 'csv'|'vcf'|'linkedin', label }       → { importId }
 * POST { action: 'batch', importId, contacts: Contact[] (≤ 1,000) }      → counts
 * POST { action: 'finish', importId, rowsRead, skipped }                 → counts
 * DELETE ?id=<importId>  takes back everything that upload brought in.
 */

const MAX_BATCH = 1000;
const FILE_SOURCES = ['csv', 'vcf', 'linkedin'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

export async function POST(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return bad('Bad request');
  }
  const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };

  if (body.action === 'start') {
    const source = body.source as (typeof FILE_SOURCES)[number];
    if (!FILE_SOURCES.includes(source)) return bad('Unknown file type.');
    const { data, error } = await db
      .from('messenger_imports')
      .insert({ client_id: m.clientId, source, label: cleanText(body.label) ?? 'Upload', created_by: m.actor })
      .select('id')
      .single();
    if (error || !data) return bad('Could not start the upload.', 500);
    await audit(db, m.clientId, m.actor, 'import_start', { importId: data.id, source });
    return NextResponse.json({ importId: data.id }, { headers: noStore });
  }

  if (typeof body.importId !== 'string' || !UUID.test(body.importId)) return bad('importId required');
  const { data: imp } = await db
    .from('messenger_imports')
    .select('id, source, status, rows_read, added, merged, skipped')
    .eq('client_id', m.clientId)
    .eq('id', body.importId)
    .maybeSingle();
  if (!imp) return bad('Upload not found.', 404);
  if (imp.status !== 'running') return bad('This upload is already finished.', 409);

  if (body.action === 'batch') {
    if (!Array.isArray(body.contacts) || body.contacts.length > MAX_BATCH) return bad(`Send up to ${MAX_BATCH} contacts at a time.`);
    const contacts = body.contacts.filter((c): c is Partial<Contact> => Boolean(c) && typeof c === 'object');
    try {
      const r = await applyContacts(db, m.clientId, goal, { source: imp.source, importId: imp.id }, contacts);
      const next = { added: imp.added + r.added, merged: imp.merged + r.merged, skipped: imp.skipped + r.skipped };
      await db.from('messenger_imports').update(next).eq('client_id', m.clientId).eq('id', imp.id);
      return NextResponse.json({ ...r, totals: next }, { headers: noStore });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await db.from('messenger_imports').update({ status: 'failed', error: message.slice(0, 300), finished_at: new Date().toISOString() }).eq('client_id', m.clientId).eq('id', imp.id);
      return bad('Part of the upload failed. What came in before it is kept; try the file again and nothing is added twice.', 500);
    }
  }

  if (body.action === 'finish') {
    const update = {
      status: 'done',
      rows_read: int(body.rowsRead),
      skipped: imp.skipped + int(body.skipped),
      finished_at: new Date().toISOString(),
    };
    await db.from('messenger_imports').update(update).eq('client_id', m.clientId).eq('id', imp.id);
    await audit(db, m.clientId, m.actor, 'import_done', { importId: imp.id, added: imp.added, merged: imp.merged, skipped: update.skipped });
    return NextResponse.json({ ok: true, added: imp.added, merged: imp.merged, skipped: update.skipped, rowsRead: update.rows_read }, { headers: noStore });
  }

  return bad('Unknown action.');
}

export async function DELETE(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!UUID.test(id)) return bad('id required');
  const { data: imp } = await db.from('messenger_imports').select('id, source').eq('client_id', m.clientId).eq('id', id).maybeSingle();
  if (!imp) return bad('Upload not found.', 404);
  if (imp.source === 'google') return bad('Disconnect Google to remove what it brought in.');
  const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };
  const r = await deleteImportData(db, m.clientId, { importId: id }, goal);
  await db.from('messenger_imports').update({ status: 'deleted' }).eq('client_id', m.clientId).eq('id', id);
  await audit(db, m.clientId, m.actor, 'import_deleted', { importId: id, ...r });
  return NextResponse.json({ ok: true, ...r }, { headers: noStore });
}
