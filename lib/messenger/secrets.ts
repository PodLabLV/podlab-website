import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Messenger Lab token encryption (rule 5: encrypt tokens).
 *
 * MESSENGER_TOKEN_KEY is 32 random bytes, base64. Make one with:
 *   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 * Rotating it makes every stored connection unreadable: customers reconnect.
 */

function key(): Buffer {
  const raw = process.env.MESSENGER_TOKEN_KEY;
  if (!raw) throw new Error('MESSENGER_TOKEN_KEY is not set');
  const k = Buffer.from(raw, 'base64');
  if (k.length !== 32) throw new Error('MESSENGER_TOKEN_KEY must be 32 bytes, base64');
  return k;
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, all base64url. */
export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

export function open(sealed: string): string {
  const [v, iv, tag, body] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('Unreadable token');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}

/** Signed, expiring OAuth state: which client started the connection, bound to a browser nonce. */
export function signState(payload: { clientId: string; nonce: string; exp: number }): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', key()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function readState(state: string, now = Date.now()): { clientId: string; nonce: string } | null {
  const [body, sig] = state.split('.');
  if (!body || !sig) return null;
  const want = createHmac('sha256', key()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { clientId: string; nonce: string; exp: number };
    if (typeof p.exp !== 'number' || p.exp < now) return null;
    return { clientId: p.clientId, nonce: p.nonce };
  } catch {
    return null;
  }
}

export const newNonce = () => randomBytes(16).toString('base64url');
