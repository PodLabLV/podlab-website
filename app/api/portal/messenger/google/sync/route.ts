import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { syncConnection } from '@/lib/messenger/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** POST { connectionId } → sync now. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  if (m.preview) return NextResponse.json({ error: 'Read-only preview.' }, { status: 403 });
  let body: { connectionId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  if (typeof body.connectionId !== 'string' || !UUID.test(body.connectionId)) return NextResponse.json({ error: 'connectionId required' }, { status: 400 });
  const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };
  try {
    const r = await syncConnection(db, m.clientId, body.connectionId, goal, m.actor);
    await audit(db, m.clientId, m.actor, 'google_sync', { ...r });
    return NextResponse.json({ ok: true, ...r }, { headers: noStore });
  } catch {
    return NextResponse.json({ error: 'The sync failed. If it keeps failing, reconnect Google.' }, { status: 502 });
  }
}
