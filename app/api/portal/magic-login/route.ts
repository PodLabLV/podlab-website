import { reportError } from '@/lib/alerts';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { rateLimit } from '@/lib/api-utils';
import { ACCESS_COOKIE } from '@/lib/portal-invite';
import { safePortalNext } from '@/lib/portal-next';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST — spend a parked one-time sign-in link (type magiclink, made by staff
 * for someone who already has a login) and hand the browser its session.
 *
 * Only runs on a tap on /login/continue, never on the GET that opened the
 * link, so a text or email preview fetching the link spends nothing. The
 * cookie is cleared whatever happens.
 */
export async function POST(req: NextRequest) {
  const { limited } = rateLimit(req, { maxRequests: 8, windowMs: 60_000 });
  if (limited) return NextResponse.json({ error: 'Too many tries. Wait a minute.' }, { status: 429 });

  let parked: { t?: string; type?: string; next?: string } = {};
  try {
    parked = JSON.parse(req.cookies.get(ACCESS_COOKIE)?.value ?? '{}');
  } catch {
    parked = {};
  }

  const done = (body: object, status = 200) => {
    const res = NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
    res.cookies.set(ACCESS_COOKIE, '', { path: '/', maxAge: 0 });
    return res;
  };

  if (!parked.t || parked.type !== 'magiclink') return done({ error: 'expired' }, 400);

  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const verified = await auth.auth.verifyOtp({ token_hash: parked.t, type: 'magiclink' });
  if (verified.error || !verified.data.session) {
    reportError('[portal] magic link rejected', verified.error?.message);
    return done({ error: 'expired' }, 400);
  }

  const s = verified.data.session;
  return done({ access_token: s.access_token, refresh_token: s.refresh_token, next: safePortalNext(parked.next) ?? '/portal' });
}
