import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { noStore, resolveMessenger } from '@/lib/messenger/access';
import { LIST_COLUMNS } from '@/lib/messenger/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The sorting queue: the next 25 to 50 people nobody has sorted, best match
 * first. The customer never has to finish the list. They work through the top
 * of it, and the top is where the value is.
 *
 * GET ?size=25 (10 to 50)&skip=<comma-separated ids shown already this session>
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  const p = new URL(req.url).searchParams;
  const size = Math.min(Math.max(Number(p.get('size')) || 25, 10), 50);
  const skip = (p.get('skip') ?? '').split(',').filter((id) => UUID.test(id)).slice(0, 200);
  let q = db
    .from('messenger_people')
    .select(LIST_COLUMNS, { count: 'exact' })
    .eq('client_id', m.clientId)
    .is('sort_group', null)
    .neq('suggested_group', 'dnc');
  if (skip.length) q = q.not('id', 'in', `(${skip.join(',')})`);
  const { data, error, count } = await q.order('fit_score', { ascending: false }).order('display_name').limit(size);
  if (error) return NextResponse.json({ error: 'Could not load the queue.' }, { status: 500 });
  return NextResponse.json({ people: data ?? [], remaining: count ?? 0 }, { headers: noStore });
}
