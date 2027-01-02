import { NextResponse } from 'next/server';
import { admin, resolveStaff } from '@/lib/portal-server';
import { audit, loadSettings, noStore } from '@/lib/messenger/access';
import { rescoreAll } from '@/lib/messenger/store';
import { cleanText } from '@/lib/messenger/normalize';
import { createMagicLink, sendAccessEmail } from '@/lib/portal-invite';
import { MESSENGER_SETUP_PATH } from '@/lib/portal-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * PodLab staff: switch Messenger Lab on or off for a client, set their goal,
 * and make the setup link. Staff only (resolveStaff refuses a view-as session).
 *
 * GET   ?clientId=  → { enabled, staffAccess, goal, hasLogin, firstName, phone, email }
 * POST  { clientId, enabled?, goal_ask?, ideal_person?, area? }
 * POST  { clientId, action: 'setup_link', send?: 'email' }
 *       → { link, emailed } a one-time sign-in link to /portal/messenger/setup.
 *       Only once Messenger Lab is on and the client has a login. Making a new
 *       link can cancel the last one, so the newest is the one to send.
 *
 * Switching it on gives staff no access to the list: that stays the client's
 * call (staff_access). Switching it off hides the page but deletes nothing.
 * Setting the goal re-ranks the list on the server; staff see none of it.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GOAL_FIELDS = ['goal_ask', 'ideal_person', 'area'] as const;
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(req: Request) {
  const db = admin();
  const staff = await resolveStaff(req, db);
  if (!staff) return bad('Not authorized', 401);
  const clientId = new URL(req.url).searchParams.get('clientId') ?? '';
  if (!UUID.test(clientId)) return bad('clientId required');
  const [{ data }, { data: client }] = await Promise.all([
    db.from('messenger_settings').select('enabled, enabled_by, enabled_at, staff_access, goal_ask, ideal_person, area').eq('client_id', clientId).maybeSingle(),
    db.from('portal_clients').select('first_name, email, phone, user_id').eq('id', clientId).maybeSingle(),
  ]);
  return NextResponse.json(
    {
      enabled: Boolean(data?.enabled),
      enabledBy: data?.enabled_by ?? null,
      enabledAt: data?.enabled_at ?? null,
      staffAccess: Boolean(data?.staff_access),
      goal: { goal_ask: data?.goal_ask ?? null, ideal_person: data?.ideal_person ?? null, area: data?.area ?? null },
      hasLogin: Boolean(client?.user_id),
      firstName: client?.first_name ?? null,
      email: client?.email ?? null,
      phone: client?.phone ?? null,
    },
    { headers: noStore },
  );
}

export async function POST(req: Request) {
  const db = admin();
  const staff = await resolveStaff(req, db);
  if (!staff) return bad('Not authorized', 401);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return bad('Bad request');
  }
  if (typeof body.clientId !== 'string' || !UUID.test(body.clientId)) return bad('clientId required');
  const clientId = body.clientId;
  const { data: client } = await db.from('portal_clients').select('id, first_name, email, user_id').eq('id', clientId).maybeSingle();
  if (!client) return bad('Not found', 404);
  const actor = `${staff.name} (staff)`;

  if (body.action === 'setup_link') {
    const settings = await loadSettings(db, clientId);
    if (!settings?.enabled) return bad('Switch Messenger Lab on first.', 409);
    if (!client.user_id) return bad('This client has no portal login yet. Send their invite first.', 409);
    // The link is for the login that owns this portal, whatever email is on file.
    const { data: u } = await db.auth.admin.getUserById(client.user_id);
    const email = u?.user?.email;
    if (!email) return bad('Could not find their login.', 500);
    const link = await createMagicLink(db, email, MESSENGER_SETUP_PATH);
    if (!link) return bad('Could not make the link. Try again.', 500);
    const emailed = body.send === 'email' ? await sendAccessEmail('setup', email, link, client.first_name) : false;
    // Never the link itself: it is a sign-in.
    await audit(db, clientId, actor, 'setup_link', { emailed, to: body.send === 'email' ? email : null });
    return NextResponse.json({ link, emailed, email }, { headers: noStore });
  }

  const patch: Record<string, unknown> = {};
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') return bad('enabled must be true or false.');
    Object.assign(patch, { enabled: body.enabled, enabled_by: staff.name, enabled_at: new Date().toISOString() });
  }
  for (const k of GOAL_FIELDS) {
    if (k in body) {
      if (body[k] !== null && typeof body[k] !== 'string') return bad(`${k} must be text.`);
      patch[k] = cleanText(body[k]);
    }
  }
  if (!Object.keys(patch).length) return bad('Nothing to change.');

  const before = await loadSettings(db, clientId);
  const { error } = await db.from('messenger_settings').upsert({ client_id: clientId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'client_id' });
  if (error) return bad('Could not save.', 500);
  if ('enabled' in patch) await audit(db, clientId, actor, patch.enabled ? 'enabled' : 'disabled');

  const goalChanged = GOAL_FIELDS.filter((k) => k in patch);
  if (goalChanged.length) {
    await audit(db, clientId, actor, 'settings', Object.fromEntries(goalChanged.map((k) => [k, patch[k]])));
    const goal = {
      goal_ask: before?.goal_ask ?? null,
      ideal_person: before?.ideal_person ?? null,
      area: before?.area ?? null,
      ...Object.fromEntries(goalChanged.map((k) => [k, patch[k]])),
    } as { goal_ask: string | null; ideal_person: string | null; area: string | null };
    // Re-rank the client's list for the new goal. Staff get no count back.
    await rescoreAll(db, clientId, goal);
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}
