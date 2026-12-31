/**
 * Messenger Lab: Google connection (People API).
 *
 * Scopes: contacts.readonly (saved contacts) and contacts.other.readonly
 * (people they've emailed but never saved: the quiet winner). Never
 * gmail.readonly or gmail.metadata: both are restricted scopes and would
 * trigger a yearly outside security assessment.
 *
 * Needs a Google Cloud OAuth client (Web application) with redirect URI
 *   <NEXT_PUBLIC_SITE_URL>/api/portal/messenger/google/callback
 * and env GOOGLE_MESSENGER_CLIENT_ID / GOOGLE_MESSENGER_CLIENT_SECRET.
 * Use a separate Google Cloud project for development. Unverified apps are
 * capped at 100 users, and in Testing status sign-ins expire after 7 days.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { SITE_URL } from '@/lib/portal-email';
import { open, seal } from './secrets';
import { emptyContact, type Contact } from './normalize';
import { applyContacts, rebuildPerson, loadSuppressed } from './store';
import type { Goal } from './suggest';

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/contacts.other.readonly',
];

export const REDIRECT_PATH = '/api/portal/messenger/google/callback';

export function googleConfigured(): boolean {
  return Boolean(process.env.GOOGLE_MESSENGER_CLIENT_ID && process.env.GOOGLE_MESSENGER_CLIENT_SECRET && process.env.MESSENGER_TOKEN_KEY);
}

const redirectUri = () => `${SITE_URL}${REDIRECT_PATH}`;

export function authorizeUrl(state: string): string {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', process.env.GOOGLE_MESSENGER_CLIENT_ID!);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('include_granted_scopes', 'false');
  u.searchParams.set('state', state);
  return u.toString();
}

interface TokenSet {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
  id_token?: string;
}

async function tokenRequest(params: Record<string, string>): Promise<TokenSet> {
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_MESSENGER_CLIENT_ID!,
      client_secret: process.env.GOOGLE_MESSENGER_CLIENT_SECRET!,
      ...params,
    }),
  });
  const j = (await r.json().catch(() => ({}))) as TokenSet & { error?: string; error_description?: string };
  if (!r.ok) throw new GoogleError(j.error === 'invalid_grant' ? 'revoked' : 'token', j.error_description || j.error || `HTTP ${r.status}`);
  return j;
}

export class GoogleError extends Error {
  constructor(public kind: 'revoked' | 'token' | 'api' | 'expired_sync', message: string) {
    super(message);
  }
}

export async function exchangeCode(code: string): Promise<{ refreshToken: string; email: string | null; scopes: string[] }> {
  const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  if (!t.refresh_token) throw new GoogleError('token', 'Google did not return a refresh token');
  let email: string | null = null;
  if (t.id_token) {
    try {
      // From Google's own token endpoint over TLS, so the payload is read without re-verifying the signature.
      const payload = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString('utf8')) as { email?: string };
      email = payload.email?.toLowerCase() ?? null;
    } catch {}
  }
  return { refreshToken: t.refresh_token, email, scopes: t.scope.split(' ') };
}

async function accessToken(sealed: string): Promise<string> {
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: open(sealed) });
  return t.access_token;
}

export async function revoke(sealed: string): Promise<void> {
  try {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(open(sealed))}`, { method: 'POST' });
  } catch {}
}

// ── People API ───────────────────────────────────────────────────────────────

interface GPerson {
  resourceName: string;
  metadata?: { deleted?: boolean };
  names?: Array<{ givenName?: string; familyName?: string; displayName?: string }>;
  emailAddresses?: Array<{ value?: string }>;
  phoneNumbers?: Array<{ value?: string; canonicalForm?: string }>;
  organizations?: Array<{ name?: string; title?: string }>;
  addresses?: Array<{ city?: string; region?: string }>;
  urls?: Array<{ value?: string }>;
}

export function toContact(p: GPerson): Contact {
  const c = emptyContact();
  const n = p.names?.[0];
  c.firstName = n?.givenName ?? null;
  c.lastName = n?.familyName ?? null;
  if (!c.firstName && !c.lastName) c.fullName = n?.displayName ?? null;
  c.emails = (p.emailAddresses ?? []).map((e) => e.value ?? '').filter(Boolean);
  c.phones = (p.phoneNumbers ?? []).map((ph) => ph.canonicalForm || ph.value || '').filter(Boolean);
  c.company = p.organizations?.[0]?.name ?? null;
  c.title = p.organizations?.[0]?.title ?? null;
  c.city = p.addresses?.[0]?.city ?? null;
  c.region = p.addresses?.[0]?.region ?? null;
  c.profileLinks = (p.urls ?? []).map((u) => u.value ?? '').filter(Boolean);
  c.externalId = p.resourceName;
  return c;
}

type Endpoint = 'connections' | 'other';

const ENDPOINTS: Record<Endpoint, { url: string; fields: string; list: 'connections' | 'otherContacts' }> = {
  connections: {
    url: 'https://people.googleapis.com/v1/people/me/connections',
    fields: 'personFields=names,emailAddresses,phoneNumbers,organizations,addresses,urls,metadata',
    list: 'connections',
  },
  other: {
    url: 'https://people.googleapis.com/v1/otherContacts',
    fields: 'readMask=names,emailAddresses,phoneNumbers,metadata',
    list: 'otherContacts',
  },
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One page, with backoff on 429 and 5xx (rate limits are respected, never hammered). */
async function getPage(token: string, url: string): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) return (await r.json()) as Record<string, unknown>;
    if (r.status === 410 || r.status === 400) {
      const body = await r.text();
      if (r.status === 410 || /sync token/i.test(body)) throw new GoogleError('expired_sync', 'Sync token expired');
      throw new GoogleError('api', body.slice(0, 300));
    }
    if (r.status === 429 || r.status >= 500) {
      await pause(1000 * 2 ** attempt);
      continue;
    }
    throw new GoogleError(r.status === 401 || r.status === 403 ? 'revoked' : 'api', `People API ${r.status}`);
  }
  throw new GoogleError('api', 'People API kept refusing (rate limited)');
}

/** Every page of one endpoint. With a sync token, only changes since then. */
async function* pages(token: string, ep: Endpoint, syncToken: string | null) {
  const e = ENDPOINTS[ep];
  let pageToken: string | null = null;
  do {
    const u = `${e.url}?${e.fields}&pageSize=1000&requestSyncToken=true${syncToken ? `&syncToken=${encodeURIComponent(syncToken)}` : ''}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const page = await getPage(token, u);
    yield { people: (page[e.list] as GPerson[] | undefined) ?? [], nextSyncToken: (page.nextSyncToken as string | undefined) ?? null };
    pageToken = (page.nextPageToken as string | undefined) ?? null;
    if (pageToken) await pause(250);
  } while (pageToken);
}

export interface SyncResult {
  added: number;
  merged: number;
  skipped: number;
  removed: number;
  full: boolean;
}

/**
 * Sync one connection: a full read the first time (or when a sync token has
 * expired, which happens after 7 days), changes only after that. A contact the
 * customer deleted in Google takes its record back out of the list.
 */
export async function syncConnection(db: SupabaseClient, clientId: string, connectionId: string, goal: Goal, actor: string): Promise<SyncResult> {
  const { data: conn, error } = await db
    .from('messenger_connections')
    .select('id, token_ciphertext, sync_tokens, status')
    .eq('client_id', clientId)
    .eq('id', connectionId)
    .maybeSingle();
  if (error || !conn) throw new Error('Connection not found');
  if (!conn.token_ciphertext || conn.status === 'disconnected') throw new Error('Connection is not active');

  const { data: imp } = await db
    .from('messenger_imports')
    .insert({ client_id: clientId, source: 'google', connection_id: connectionId, label: 'Google sync', created_by: actor })
    .select('id')
    .single();
  const importId = (imp as { id: string } | null)?.id ?? null;

  const result: SyncResult = { added: 0, merged: 0, skipped: 0, removed: 0, full: false };
  const tokens = { ...(conn.sync_tokens as Record<string, string>) };
  try {
    const token = await accessToken(conn.token_ciphertext);
    for (const ep of ['connections', 'other'] as Endpoint[]) {
      let sync: string | null = tokens[ep] ?? null;
      let attempt = 0;
      for (;;) {
        try {
          for await (const page of pages(token, ep, sync)) {
            const live = page.people.filter((p) => !p.metadata?.deleted);
            const gone = page.people.filter((p) => p.metadata?.deleted).map((p) => `id:${p.resourceName}`);
            if (live.length) {
              const r = await applyContacts(db, clientId, goal, { source: 'google', importId, connectionId }, live.map(toContact));
              result.added += r.added;
              result.merged += r.merged;
              result.skipped += r.skipped;
            }
            if (gone.length) result.removed += await removeRecords(db, clientId, gone, goal);
            if (page.nextSyncToken) tokens[ep] = page.nextSyncToken;
          }
          if (!sync) result.full = true;
          break;
        } catch (e) {
          if (e instanceof GoogleError && e.kind === 'expired_sync' && attempt === 0) {
            sync = null; // be ready to do a full one
            attempt++;
            continue;
          }
          throw e;
        }
      }
    }
    await db
      .from('messenger_connections')
      .update({ sync_tokens: tokens, last_sync_at: new Date().toISOString(), status: 'active', error: null, updated_at: new Date().toISOString() })
      .eq('client_id', clientId)
      .eq('id', connectionId);
    if (importId)
      await db
        .from('messenger_imports')
        .update({ status: 'done', added: result.added, merged: result.merged, skipped: result.skipped, finished_at: new Date().toISOString() })
        .eq('client_id', clientId)
        .eq('id', importId);
    return result;
  } catch (e) {
    const revoked = e instanceof GoogleError && e.kind === 'revoked';
    const message = revoked ? 'Google access was removed or expired. Reconnect Google to keep this list current.' : 'The last Google sync failed. We will try again tomorrow.';
    await db.from('messenger_connections').update({ status: 'error', error: message, updated_at: new Date().toISOString() }).eq('client_id', clientId).eq('id', connectionId);
    if (importId) await db.from('messenger_imports').update({ status: 'failed', error: message, finished_at: new Date().toISOString() }).eq('client_id', clientId).eq('id', importId);
    throw e;
  }
}

/** Contacts deleted at the source: drop their records and rebuild whoever they belonged to. */
async function removeRecords(db: SupabaseClient, clientId: string, keys: string[], goal: Goal): Promise<number> {
  const { data } = await db.from('messenger_source_records').select('person_id').eq('client_id', clientId).eq('source', 'google').in('external_key', keys);
  const ids = [...new Set((data ?? []).map((r: { person_id: string }) => r.person_id))];
  await db.from('messenger_source_records').delete().eq('client_id', clientId).eq('source', 'google').in('external_key', keys);
  const suppressed = await loadSuppressed(db, clientId);
  let removed = 0;
  for (const id of ids) if (!(await rebuildPerson(db, clientId, id, goal, suppressed))) removed++;
  return removed;
}

export async function storeConnection(
  db: SupabaseClient,
  clientId: string,
  t: { refreshToken: string; email: string | null; scopes: string[] },
): Promise<string> {
  const row = {
    client_id: clientId,
    provider: 'google',
    account_email: t.email,
    scopes: t.scopes,
    token_ciphertext: seal(t.refreshToken),
    status: 'active',
    error: null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await db.from('messenger_connections').upsert(row, { onConflict: 'client_id,provider,account_email' }).select('id').single();
  if (error || !data) throw new Error(`connection save failed: ${error?.message}`);
  return (data as { id: string }).id;
}
