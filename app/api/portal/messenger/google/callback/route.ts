import { NextResponse, after } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { admin } from '@/lib/portal-server';
import { reportError } from '@/lib/alerts';
import { audit, loadSettings } from '@/lib/messenger/access';
import { exchangeCode, GOOGLE_SCOPES, storeConnection, syncConnection } from '@/lib/messenger/google';
import { readState } from '@/lib/messenger/secrets';
import { SITE_URL } from '@/lib/portal-email';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Google sends the browser back here. Checks the signed state against the
 * cookie nonce, stores the encrypted refresh token, starts the first sync in
 * the background and sends the customer back to Messenger Lab.
 */
const backTo = (page: string, status: string) => {
  const res = NextResponse.redirect(`${SITE_URL}${page}?google=${status}`, 303);
  res.cookies.set('messenger_oauth', '', { path: '/api/portal/messenger/google', maxAge: 0 });
  res.cookies.set('messenger_oauth_back', '', { path: '/api/portal/messenger/google', maxAge: 0 });
  return res;
};

const sameNonce = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function GET(req: Request) {
  const url = new URL(req.url);
  // Started from the setup screens: go back there. A fixed page, never a URL from the request.
  const page = /(?:^|;\s*)messenger_oauth_back=setup(?:;|$)/.test(req.headers.get('cookie') ?? '') ? '/portal/messenger/setup' : '/portal/messenger';
  const back = (status: string) => backTo(page, status);
  if (url.searchParams.get('error')) return back('canceled');
  const code = url.searchParams.get('code');
  const state = readState(url.searchParams.get('state') ?? '');
  const cookie = req.headers.get('cookie')?.match(/(?:^|;\s*)messenger_oauth=([^;]+)/)?.[1] ?? '';
  if (!code || !state || !cookie || !sameNonce(cookie, state.nonce)) return back('failed');

  const db = admin();
  const settings = await loadSettings(db, state.clientId);
  if (!settings?.enabled) return back('failed');

  try {
    const t = await exchangeCode(code);
    // The customer can untick boxes on Google's screen. Contacts is the point.
    const contactsScope = GOOGLE_SCOPES[2];
    if (!t.scopes.includes(contactsScope)) return back('needs-contacts');
    const connectionId = await storeConnection(db, state.clientId, t);
    await audit(db, state.clientId, t.email ?? 'customer', 'google_connected', { scopes: t.scopes });
    const goal = { goal_ask: settings.goal_ask, ideal_person: settings.ideal_person, area: settings.area };
    after(async () => {
      try {
        await syncConnection(db, state.clientId, connectionId, goal, 'Google sync');
      } catch (e) {
        reportError('[messenger] first google sync failed', e instanceof Error ? e.message : String(e));
      }
    });
    return back('connected');
  } catch (e) {
    reportError('[messenger] google connect failed', e instanceof Error ? e.message : String(e));
    return back('failed');
  }
}
