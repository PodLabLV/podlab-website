import { NextResponse } from 'next/server';
import { admin, resolveCaller, resolveStaff } from '@/lib/portal-server';
import { loadCreativeLab } from '@/lib/portal/creativelab-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET — is this client in CreativeLab, and their weekly call link. Client: their own. Staff: ?clientId=. */
export async function GET(req: Request) {
  const db = admin();
  const staff = await resolveStaff(req, db);
  const clientId = staff ? new URL(req.url).searchParams.get('clientId') : (await resolveCaller(req, db))?.clientId ?? null;
  if (!clientId) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });
  return NextResponse.json(await loadCreativeLab(db, clientId), { headers: { 'Cache-Control': 'no-store' } });
}
