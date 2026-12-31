import { NextResponse } from 'next/server';
import { admin, resolveStaff } from '@/lib/portal-server';
import { audit, noStore } from '@/lib/messenger/access';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * PodLab staff switch Messenger Lab on or off for a client.
 *
 * GET   ?clientId=  → { enabled }
 * POST  { clientId, enabled }
 *
 * Switching it on gives staff no access to the list: that stays the client's
 * call (staff_access). Switching it off hides the page but deletes nothing.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const db = admin();
  const staff = await resolveStaff(req, db);
  if (!staff) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });
  const clientId = new URL(req.url).searchParams.get('clientId') ?? '';
  if (!UUID.test(clientId)) return NextResponse.json({ error: 'clientId required' }, { status: 400 });
  const { data } = await db.from('messenger_settings').select('enabled, enabled_by, enabled_at, staff_access').eq('client_id', clientId).maybeSingle();
  return NextResponse.json({ enabled: Boolean(data?.enabled), enabledBy: data?.enabled_by ?? null, enabledAt: data?.enabled_at ?? null, staffAccess: Boolean(data?.staff_access) }, { headers: noStore });
}

export async function POST(req: Request) {
  const db = admin();
  const staff = await resolveStaff(req, db);
  if (!staff) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });
  let body: { clientId?: unknown; enabled?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  if (typeof body.clientId !== 'string' || !UUID.test(body.clientId) || typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'Send { clientId, enabled }.' }, { status: 400 });
  }
  const { data: client } = await db.from('portal_clients').select('id').eq('id', body.clientId).maybeSingle();
  if (!client) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { error } = await db.from('messenger_settings').upsert(
    {
      client_id: body.clientId,
      enabled: body.enabled,
      enabled_by: staff.name,
      enabled_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'client_id' },
  );
  if (error) return NextResponse.json({ error: 'Could not save.' }, { status: 500 });
  await audit(db, body.clientId, `${staff.name} (staff)`, body.enabled ? 'enabled' : 'disabled');
  return NextResponse.json({ ok: true, enabled: body.enabled }, { headers: noStore });
}
