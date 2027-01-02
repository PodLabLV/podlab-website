import { NextRequest, NextResponse } from 'next/server';
import { ACCESS_COOKIE } from '@/lib/portal-invite';
import { safePortalNext } from '@/lib/portal-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
const TYPES = new Set(['invite', 'recovery', 'magiclink']);

/**
 * GET — where the invite and reset emails point. Parks the token in an httpOnly
 * cookie and sends the browser to a clean /login/set-password, so the token is
 * never in a page URL that analytics would record. Spends nothing: the token is
 * verified only when a password is submitted.
 *
 * type=magiclink (a staff-made setup link for someone who already has a login)
 * goes to /login/continue instead, where one tap spends the token and signs
 * them in, then on to `next`. `next` must be a same-site /portal/ path; any
 * other value is dropped and they land on /portal.
 */
export async function GET(req: NextRequest) {
  const tokenHash = req.nextUrl.searchParams.get('token_hash') ?? '';
  const type = req.nextUrl.searchParams.get('type') ?? '';

  // A relative Location on purpose: behind podlablv.com's proxy this request's own
  // host is podlab-site.vercel.app, and the cookie only comes back on podlablv.com.
  const go = (path: string) => {
    const res = new NextResponse(null, { status: 303 });
    res.headers.set('Location', path);
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('Cache-Control', 'no-store');
    return res;
  };

  if (!TOKEN.test(tokenHash) || !TYPES.has(type)) return go('/login/set-password?state=invalid');

  const magic = type === 'magiclink';
  const next = magic ? (safePortalNext(req.nextUrl.searchParams.get('next')) ?? '/portal') : undefined;
  const res = go(magic ? '/login/continue' : `/login/set-password?kind=${type}`);
  res.cookies.set(ACCESS_COOKIE, JSON.stringify({ t: tokenHash, type, next }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24,
  });
  return res;
}
