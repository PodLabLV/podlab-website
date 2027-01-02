import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { mergePeople } from '@/lib/messenger/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Possible duplicates the system would not merge on its own: same name only,
 * or a shared phone or email with a different first name.
 *
 * GET                                   pending suggestions with both people
 * POST { id, decision: 'merge'|'dismiss', keep?: personId }
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PEOPLE = 'id, display_name, company, title, city, phones, emails, sources';

export async function GET(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const { data, error } = await db
    .from('messenger_merge_suggestions')
    .select(`id, reason, created_at, a:messenger_people!messenger_suggestions_a_fkey(${PEOPLE}), b:messenger_people!messenger_suggestions_b_fkey(${PEOPLE})`)
    .eq('client_id', m.clientId)
    .eq('status', 'pending')
    .order('created_at')
    .limit(50);
  if (error) return NextResponse.json({ error: 'Could not load suggestions.' }, { status: 500 });
  return NextResponse.json({ suggestions: data ?? [] }, { headers: noStore });
}

export async function POST(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  if (typeof body.id !== 'string' || !UUID.test(body.id) || !['merge', 'dismiss'].includes(body.decision as string)) {
    return NextResponse.json({ error: 'Send { id, decision }.' }, { status: 400 });
  }
  const { data: s } = await db
    .from('messenger_merge_suggestions')
    .select('id, person_a, person_b, status')
    .eq('client_id', m.clientId)
    .eq('id', body.id)
    .maybeSingle();
  if (!s || s.status !== 'pending') return NextResponse.json({ error: 'Not found.' }, { status: 404 });

  if (body.decision === 'merge') {
    const keep = body.keep === s.person_b ? s.person_b : s.person_a;
    const drop = keep === s.person_a ? s.person_b : s.person_a;
    const goal = { goal_ask: m.settings.goal_ask, ideal_person: m.settings.ideal_person, area: m.settings.area };
    // Mark first: merging deletes the dropped person, which cascades this row away.
    await db.from('messenger_merge_suggestions').update({ status: 'merged', decided_by: m.actor, decided_at: new Date().toISOString() }).eq('client_id', m.clientId).eq('id', s.id);
    try {
      await mergePeople(db, m.clientId, keep, drop, goal);
    } catch {
      await db.from('messenger_merge_suggestions').update({ status: 'pending', decided_by: null, decided_at: null }).eq('client_id', m.clientId).eq('id', s.id);
      return NextResponse.json({ error: 'Could not merge. Try again.' }, { status: 500 });
    }
    await audit(db, m.clientId, m.actor, 'merge', { keep, drop });
    return NextResponse.json({ ok: true, kept: keep }, { headers: noStore });
  }

  await db.from('messenger_merge_suggestions').update({ status: 'dismissed', decided_by: m.actor, decided_at: new Date().toISOString() }).eq('client_id', m.clientId).eq('id', s.id);
  return NextResponse.json({ ok: true }, { headers: noStore });
}
