import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { rescoreAll, summary } from '@/lib/messenger/store';
import { googleConfigured } from '@/lib/messenger/google';
import { cleanText } from '@/lib/messenger/normalize';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Messenger Lab home.
 *
 * GET    the goal, the headline numbers, sources and recent imports.
 * PATCH  { goal_ask?, ideal_person?, area?, staff_access? }
 *        Changing the goal re-ranks everyone by fit.
 */
export async function GET(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const [stats, imports, connections] = await Promise.all([
    summary(db, m.clientId),
    db
      .from('messenger_imports')
      .select('id, source, label, status, rows_read, added, merged, skipped, error, created_by, created_at, finished_at')
      .eq('client_id', m.clientId)
      .neq('status', 'deleted')
      .order('created_at', { ascending: false })
      .limit(20),
    // Never select token_ciphertext into a response.
    db.from('messenger_connections').select('id, provider, status, account_email, last_sync_at, error, created_at').eq('client_id', m.clientId).neq('status', 'disconnected'),
  ]);
  const { settings } = m;
  return NextResponse.json(
    {
      settings: {
        goal_ask: settings.goal_ask,
        ideal_person: settings.ideal_person,
        area: settings.area,
        staff_access: settings.staff_access,
        staff_access_at: settings.staff_access_at,
      },
      summary: stats,
      imports: imports.data ?? [],
      connections: connections.data ?? [],
      google: { available: googleConfigured() },
      preview: m.preview,
    },
    { headers: noStore },
  );
}

const GOAL_FIELDS = ['goal_ask', 'ideal_person', 'area'] as const;

export async function PATCH(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  for (const k of GOAL_FIELDS) {
    if (k in body) {
      if (body[k] !== null && typeof body[k] !== 'string') return NextResponse.json({ error: `${k} must be text.` }, { status: 400 });
      patch[k] = cleanText(body[k]);
    }
  }
  if ('staff_access' in body) {
    if (typeof body.staff_access !== 'boolean') return NextResponse.json({ error: 'staff_access must be true or false.' }, { status: 400 });
    // Only the account owner or their team decides this: never staff.
    if (m.caller.isStaff) return NextResponse.json({ error: 'Only the client can change staff access.' }, { status: 403 });
    patch.staff_access = body.staff_access;
    patch.staff_access_at = new Date().toISOString();
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });

  const { error } = await db.from('messenger_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('client_id', m.clientId);
  if (error) return NextResponse.json({ error: 'Could not save. Try again.' }, { status: 500 });
  await audit(db, m.clientId, m.actor, 'settings', patch);

  let rescored = 0;
  if (GOAL_FIELDS.some((k) => k in patch)) {
    const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area, ...patch } as {
      goal_ask: string | null;
      ideal_person: string | null;
      area: string | null;
    };
    rescored = await rescoreAll(db, m.clientId, goal);
  }
  return NextResponse.json({ ok: true, rescored }, { headers: noStore });
}
