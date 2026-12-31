import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/portal-server';
import { reportError } from '@/lib/alerts';
import { googleConfigured, syncConnection } from '@/lib/messenger/google';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Daily Google contacts sync (vercel.json cron). Google sync tokens expire
 * after 7 days, so a daily run keeps every list on cheap change-only syncs.
 * Oldest sync first; stops before the function's time runs out and picks up
 * the rest tomorrow.
 */
function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(req.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });
  if (!googleConfigured()) return NextResponse.json({ ok: true, skipped: 'google not configured' });
  const started = Date.now();
  const db = admin();
  const { data: conns } = await db
    .from('messenger_connections')
    .select('id, client_id, last_sync_at')
    .eq('provider', 'google')
    .eq('status', 'active')
    .order('last_sync_at', { ascending: true, nullsFirst: true })
    .limit(200);

  let synced = 0;
  let failed = 0;
  for (const c of conns ?? []) {
    if (Date.now() - started > 240_000) break;
    const { data: s } = await db.from('messenger_settings').select('enabled, goal_ask, ideal_person, area').eq('client_id', c.client_id).maybeSingle();
    if (!s?.enabled) continue;
    try {
      await syncConnection(db, c.client_id, c.id, { goal_ask: s.goal_ask, ideal_person: s.ideal_person, area: s.area }, 'Daily sync');
      synced++;
    } catch (e) {
      failed++;
      reportError('[messenger] daily sync failed', e instanceof Error ? e.message : String(e));
    }
  }
  return NextResponse.json({ ok: true, synced, failed, pending: (conns?.length ?? 0) - synced - failed });
}
