'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { getSupabaseBrowser } from '@/lib/supabase-browser';

// Where a staff-made setup link lands (via /api/portal/access, which parked
// the token in a cookie). One tap signs them in; no password. The tap is what
// spends the link, so a text or email preview opening it first burns nothing.

export default function ContinuePage() {
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/portal/magic-login', { method: 'POST' });
      const json = (await res.json().catch(() => ({}))) as { error?: string; access_token?: string; refresh_token?: string; next?: string };
      if (json.error === 'expired') return setExpired(true);
      if (!res.ok || !json.access_token || !json.refresh_token) throw new Error(json.error || 'Something went wrong. Tap Start again.');
      const { error: sessionError } = await getSupabaseBrowser().auth.setSession({ access_token: json.access_token, refresh_token: json.refresh_token });
      if (sessionError) throw new Error('Something went wrong. Tap Start again.');
      window.location.href = json.next ?? '/portal';
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Tap Start again.');
      setBusy(false);
    }
  }

  return (
    <main className="portal relative flex min-h-svh flex-col bg-black px-6 py-6 md:px-12">
      <div className="flex items-center justify-between">
        <Image src="/portal/podlab-portal-green.png" alt="PodLab Portal" width={720} height={229} priority unoptimized className="h-auto w-[132px] md:w-[156px]" />
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-16">
        {expired ? (
          <>
            <h1 className="text-4xl font-bold leading-[1.1] tracking-tight text-[#eeeeee]">This link has expired.</h1>
            <p className="mt-5 text-[19px] leading-relaxed text-[#eeeeee]/85">
              Each link works once, for about an hour. Call or text the person who sent it and ask for a new one.
            </p>
            <Link href="/login" className="mt-8 flex min-h-[56px] w-full items-center justify-center border border-[#eeeeee]/40 px-6 text-[18px] font-semibold text-[#eeeeee]">
              Sign in with a password instead
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-4xl font-bold leading-[1.1] tracking-tight text-[#eeeeee]">Welcome. Let&apos;s get you set up.</h1>
            <p className="mt-5 text-[19px] leading-relaxed text-[#eeeeee]/85">Tap the green button to start. You don&apos;t need a password.</p>
            {error && (
              <p role="alert" className="mt-6 border-l-2 border-red-500 bg-red-500/5 px-4 py-3 text-[18px] text-red-300">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={go}
              disabled={busy}
              className="mt-8 flex min-h-[64px] w-full items-center justify-center bg-[#2add1b] px-6 text-[20px] font-bold text-black transition hover:bg-[#eeeeee] disabled:opacity-60"
            >
              {busy ? 'Opening…' : 'Start'}
            </button>
          </>
        )}
      </div>
      <p className="mx-auto w-full max-w-md text-[17px] text-[#eeeeee]/75">
        Need help? Email{' '}
        <a href="mailto:info@podlablv.com" className="text-[#eeeeee] underline underline-offset-4">
          info@podlablv.com
        </a>
      </p>
    </main>
  );
}
