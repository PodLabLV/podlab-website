'use client';

import { useCallback, useEffect, useState } from 'react';
import { smsHref } from '@/lib/portal-next';

interface StaffState {
  enabled: boolean;
  staffAccess: boolean;
  goal: { goal_ask: string | null; ideal_person: string | null; area: string | null };
  hasLogin: boolean;
  firstName: string | null;
  email: string | null;
  phone: string | null;
}

const btn = 'portal-label border border-p-line px-4 py-2.5 !text-[12px] text-p-ink transition hover:border-p-ink disabled:opacity-40';
const input = 'w-full border border-p-line bg-p-paper px-3 py-2.5 text-[15px] text-p-ink placeholder:text-p-ink/50 focus:border-p-brandink focus:outline-none';

/**
 * Staff: switch Messenger Lab on or off for one client, set their goal, and
 * make the no-password setup link. Gives staff no access to the list itself.
 */
export default function MessengerStaffSwitch({ clientId, accessToken }: { clientId: string; accessToken: string }) {
  const [state, setState] = useState<StaffState | null>(null);
  const [goal, setGoal] = useState({ goal_ask: '', ideal_person: '', area: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  const call = useCallback(
    async <T,>(init?: { body: Record<string, unknown> }): Promise<T> => {
      const r = await fetch(`/api/portal/messenger/staff${init ? '' : `?clientId=${clientId}`}`, {
        method: init ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${accessToken}`, ...(init ? { 'Content-Type': 'application/json' } : {}) },
        body: init ? JSON.stringify({ clientId, ...init.body }) : undefined,
        cache: 'no-store',
      });
      const j = (await r.json().catch(() => ({}))) as T & { error?: string };
      if (!r.ok) throw new Error(j.error || 'Could not save.');
      return j;
    },
    [clientId, accessToken],
  );

  const load = useCallback(async () => {
    try {
      const j = await call<StaffState>();
      setState(j);
      setGoal({ goal_ask: j.goal.goal_ask ?? '', ideal_person: j.goal.ideal_person ?? '', area: j.goal.area ?? '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    }
  }, [call]);

  useEffect(() => {
    load();
  }, [load]);

  async function run(key: string, body: Record<string, unknown>, done?: string) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      const j = await call<{ link?: string; emailed?: boolean; email?: string }>({ body });
      if (j.link) setLink(j.link);
      if (body.send === 'email') setNote(j.emailed ? `Emailed to ${j.email}.` : "Email isn't set up here. Copy the link or text it instead.");
      else if (done) setNote(done);
      if (!j.link) await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setNote('Link copied.');
    } catch {
      setNote('Could not copy. Press and hold the link to copy it.');
    }
  }

  if (error && !state) return <p className="text-sm text-p-bad">{error}</p>;
  if (!state) return <p className="text-sm text-p-ink/60">Loading…</p>;

  const hi = state.firstName ? `Hi ${state.firstName}` : 'Hi';
  const text = `${hi}, it's PodLab. Here is your link to set up Messenger Lab. Tap it and follow the steps, it takes about 2 minutes: ${link ?? ''}`;

  return (
    <div className="space-y-8 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        <span className="text-p-ink">
          Messenger Lab is <strong>{state.enabled ? 'on' : 'off'}</strong>
          {state.enabled && <span className="text-p-ink/60"> · their list is {state.staffAccess ? 'shared with staff' : 'private to them'}</span>}
        </span>
        <button type="button" onClick={() => run('toggle', { enabled: !state.enabled })} disabled={Boolean(busy)} className={btn}>
          {busy === 'toggle' ? 'Saving…' : state.enabled ? 'Switch off' : 'Switch on'}
        </button>
      </div>

      <div>
        <p className="portal-label !text-[12px] text-p-ink">Their goal</p>
        <p className="mt-1 max-w-2xl text-p-ink/70">Fill this in for them so they skip that step. It ranks their list; they can still change it.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <label>
            <span className="block text-xs text-p-ink/70">The ask</span>
            <input className={`${input} mt-1`} value={goal.goal_ask} placeholder="Referrals" onChange={(e) => setGoal({ ...goal, goal_ask: e.target.value })} />
          </label>
          <label>
            <span className="block text-xs text-p-ink/70">The ideal person</span>
            <input className={`${input} mt-1`} value={goal.ideal_person} placeholder="Business owners, realtors" onChange={(e) => setGoal({ ...goal, ideal_person: e.target.value })} />
          </label>
          <label>
            <span className="block text-xs text-p-ink/70">City or area</span>
            <input className={`${input} mt-1`} value={goal.area} placeholder="Las Vegas" onChange={(e) => setGoal({ ...goal, area: e.target.value })} />
          </label>
        </div>
        <button type="button" className={`${btn} mt-3`} disabled={Boolean(busy)} onClick={() => run('goal', goal, 'Goal saved.')}>
          {busy === 'goal' ? 'Saving…' : 'Save goal'}
        </button>
      </div>

      <div>
        <p className="portal-label !text-[12px] text-p-ink">Setup link for this client</p>
        {!state.enabled ? (
          <p className="mt-1 text-p-ink/70">Switch Messenger Lab on first.</p>
        ) : !state.hasLogin ? (
          <p className="mt-1 text-p-ink/70">They need a portal login first. Send their invite from the client list.</p>
        ) : (
          <>
            <p className="mt-1 max-w-2xl text-p-ink/70">
              One tap signs them in, no password, and opens the phone setup. Text it from your own phone so it comes from someone they know.
            </p>
            {!link ? (
              <button type="button" className={`${btn} mt-3`} disabled={Boolean(busy)} onClick={() => run('link', { action: 'setup_link' })}>
                {busy === 'link' ? 'Making…' : 'Make setup link'}
              </button>
            ) : (
              <>
                <p className="mt-3 break-all border border-p-line bg-p-paper px-3 py-2 text-xs text-p-ink/80">{link}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" className={btn} onClick={copy}>
                    Copy link
                  </button>
                  <a className={btn} href={smsHref(state.phone, text)}>
                    Text it
                  </a>
                  <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => run('email', { action: 'setup_link', send: 'email' })}>
                    {busy === 'email' ? 'Sending…' : `Email it${state.email ? ` to ${state.email}` : ''}`}
                  </button>
                  <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => run('link', { action: 'setup_link' })}>
                    New link
                  </button>
                </div>
              </>
            )}
            <p className="mt-2 text-xs text-p-ink/55">
              Each link works once and expires after about an hour (Supabase default). Making a new one, or emailing one, can cancel the last, so send the newest. {state.phone ? '' : 'No phone on file, so Text it opens a blank message.'}
            </p>
          </>
        )}
      </div>

      {(note || error) && <p className={error ? 'text-p-bad' : 'text-p-ink/80'}>{error ?? note}</p>}
    </div>
  );
}
