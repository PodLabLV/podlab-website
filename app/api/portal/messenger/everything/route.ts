import { NextResponse } from 'next/server';
import { reportError } from '@/lib/alerts';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { deleteEverything, exportPeople } from '@/lib/messenger/everything';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * GET    → the customer's whole list as a CSV download.
 * DELETE { confirm: 'DELETE' } → delete the list, imports and connections.
 *
 * Both are the customer's own actions: refused to staff viewing as the client,
 * and delete is refused to teammates (only the account owner can wipe it).
 */
export async function GET(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  if (m.preview) return NextResponse.json({ error: 'Only the client can download their list.' }, { status: 403, headers: noStore });

  try {
    const { csv, count } = await exportPeople(db, m.clientId);
    await audit(db, m.clientId, m.actor, 'export', { count });
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
    return new NextResponse(csv, {
      headers: {
        ...noStore,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="messenger-lab-list-${day}.csv"`,
      },
    });
  } catch (err) {
    reportError('[messenger] export failed', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "Couldn't build the download. Try again." }, { status: 500, headers: noStore });
  }
}

export async function DELETE(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  if (m.preview) return NextResponse.json({ error: 'Only the client can delete their list.' }, { status: 403, headers: noStore });
  if (m.caller.member) return NextResponse.json({ error: 'Only the account owner can delete the whole list.' }, { status: 403, headers: noStore });

  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== 'DELETE') return NextResponse.json({ error: 'Type DELETE to confirm.' }, { status: 400, headers: noStore });

  try {
    const counts = await deleteEverything(db, m.clientId);
    await audit(db, m.clientId, m.actor, 'delete_all', counts);
    return NextResponse.json({ ok: true, ...counts }, { headers: noStore });
  } catch (err) {
    reportError('[messenger] delete all failed', err instanceof Error ? err.message : String(err));
    return NextResponse.json({ error: "Couldn't finish deleting. Try again, or email info@podlablv.com." }, { status: 500, headers: noStore });
  }
}
