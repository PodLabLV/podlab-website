import { NextResponse } from 'next/server';
import { admin } from '@/lib/portal-server';
import { audit, noStore, resolveMessenger } from '@/lib/messenger/access';
import { authorizeUrl, googleConfigured } from '@/lib/messenger/google';
import { newNonce, signState } from '@/lib/messenger/secrets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST → { url } to send the browser to Google's consent screen.
 *
 * The state is signed and names the client; a matching nonce rides in an
 * httpOnly cookie, so a callback only counts in the browser that started it.
 * Body { from: 'setup' } sends them back to the setup screens afterwards
 * (a fixed choice, never a URL).
 */
export async function POST(req: Request) {
  const db = admin();
  const m = await resolveMessenger(req, db);
  if ('error' in m) return m.error;
  if (m.preview) return NextResponse.json({ error: 'Read-only preview.' }, { status: 403 });
  if (!googleConfigured()) return NextResponse.json({ error: 'Google sign-in is not set up yet. Upload a file instead for now.' }, { status: 503 });

  const nonce = newNonce();
  const state = signState({ clientId: m.clientId, nonce, exp: Date.now() + 10 * 60_000 });
  await audit(db, m.clientId, m.actor, 'google_connect_started');
  const fromSetup = ((await req.json().catch(() => ({}))) as { from?: unknown }).from === 'setup';
  const res = NextResponse.json({ url: authorizeUrl(state) }, { headers: noStore });
  const cookie = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/api/portal/messenger/google', maxAge: 600 };
  res.cookies.set('messenger_oauth', nonce, cookie);
  res.cookies.set('messenger_oauth_back', fromSetup ? 'setup' : '', { ...cookie, maxAge: fromSetup ? 600 : 0 });
  return res;
}
