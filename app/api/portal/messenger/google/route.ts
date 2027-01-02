import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { revoke } from '@/lib/messenger/google';
import { deleteImportData } from '@/lib/messenger/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * DELETE ?id=<connectionId>&deleteData=1
 *
 * Disconnecting stops the sync, revokes our access at Google and wipes the
 * stored token. With deleteData=1 it also takes back everyone it brought in
 * (people another source also has are kept, minus Google's details).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const p = new URL(req.url).searchParams;
  const id = p.get('id') ?? '';
  if (!UUID.test(id)) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const { data: conn } = await db.from('messenger_connections').select('id, token_ciphertext').eq('client_id', m.clientId).eq('id', id).maybeSingle();
  if (!conn) return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  if (conn.token_ciphertext) await revoke(conn.token_ciphertext);
  await db
    .from('messenger_connections')
    .update({ status: 'disconnected', token_ciphertext: null, sync_tokens: {}, updated_at: new Date().toISOString() })
    .eq('client_id', m.clientId)
    .eq('id', id);

  let removed = { removed: 0, kept: 0 };
  if (p.get('deleteData') === '1') {
    const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };
    removed = await deleteImportData(db, m.clientId, { connectionId: id }, goal);
  }
  await audit(db, m.clientId, m.actor, 'google_disconnected', { deleteData: p.get('deleteData') === '1', ...removed });
  return NextResponse.json({ ok: true, ...removed }, { headers: noStore });
}
