'use client';

import { useEffect, useState } from 'react';

/** Staff: switch Messenger Lab on or off for one client. Gives staff no access to the list itself. */
export default function MessengerStaffSwitch({ clientId, accessToken }: { clientId: string; accessToken: string }) {
  const [state, setState] = useState<{ enabled: boolean; staffAccess: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/portal/messenger/staff?clientId=${clientId}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Could not load.'))))
      .then((j: { enabled: boolean; staffAccess: boolean }) => setState(j))
      .catch((e: Error) => setError(e.message));
  }, [clientId, accessToken]);

  async function toggle() {
    if (!state) return;
    setBusy(true);
    try {
      const r = await fetch('/api/portal/messenger/staff', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId, enabled: !state.enabled }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || 'Could not save.');
      setState({ ...state, enabled: !state.enabled });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  if (error && !state) return <p className="text-sm text-p-bad">{error}</p>;
  if (!state) return <p className="text-sm text-p-ink/60">Loading…</p>;
  return (
    <div className="flex flex-wrap items-center gap-4 text-sm">
      <span className="text-p-ink">
        Messenger Lab is <strong>{state.enabled ? 'on' : 'off'}</strong>
        {state.enabled && <span className="text-p-ink/60"> · their list is {state.staffAccess ? 'shared with staff' : 'private to them'}</span>}
      </span>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className="portal-label border border-p-line px-4 py-2.5 !text-[12px] text-p-ink transition hover:border-p-ink disabled:opacity-40"
      >
        {busy ? 'Saving…' : state.enabled ? 'Switch off' : 'Switch on'}
      </button>
      {error && <span className="text-p-bad">{error}</span>}
    </div>
  );
}
