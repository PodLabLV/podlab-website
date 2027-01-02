/**
 * Where a one-time sign-in link may send someone after it logs them in.
 *
 * Only same-site portal pages: a path that starts with /portal/, with no
 * scheme, host, backslash or control character. Anything else → null, so a
 * tampered link can never become an open redirect. Pure, for tests.
 */
export function safePortalNext(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  // Must be a plain absolute path. "//evil.com" and "/\evil.com" are protocol-relative to browsers.
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw, 'https://portal.invalid');
  } catch {
    return null;
  }
  // Resolve "/portal/../login" before checking the prefix.
  if (u.origin !== 'https://portal.invalid' || !u.pathname.startsWith('/portal/')) return null;
  return `${u.pathname}${u.search}`;
}

/** The page a Messenger Lab setup link lands on. */
export const MESSENGER_SETUP_PATH = '/portal/messenger/setup';

/**
 * An sms: link that opens the staff member's own Messages app with the text
 * filled in. "?&body=" is the form both iPhone and Android accept.
 */
export function smsHref(phone: string | null | undefined, body: string): string {
  const to = (phone ?? '').replace(/[^\d+]/g, '');
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}
