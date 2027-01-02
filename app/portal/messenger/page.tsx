'use client';

// Messenger Lab home: the goal, the places they know people, and the list's
// headline numbers. Phase 1 builds the list; sending comes in phase 2.

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { PageHeader, Card, StatCard, EmptyState } from '@/components/portal/Shared';
import Upload from '@/components/portal/messenger/Upload';
import ListControls from '@/components/portal/messenger/ListControls';
import { MessengerTabs, Notice, SOURCE_LABELS, inputClass, primaryBtn, quietBtn, useMessengerApi } from '@/components/portal/messenger/ui';

interface Home {
  settings: { goal_ask: string | null; ideal_person: string | null; area: string | null; staff_access: boolean; staff_access_at: string | null };
  summary: {
    total: number;
    unsorted: number;
    sorted: number;
    groups: { warm: number; cold: number; review: number; dnc: number };
    sources: Record<string, number>;
    suggestions: number;
  };
  imports: Array<{ id: string; source: string; label: string | null; status: string; rows_read: number; added: number; merged: number; skipped: number; error: string | null; created_at: string }>;
  connections: Array<{ id: string; provider: string; status: string; account_email: string | null; last_sync_at: string | null; error: string | null }>;
  google: { available: boolean };
  preview: boolean;
}

const GOOGLE_BANNERS: Record<string, { tone: 'info' | 'warn' | 'bad'; text: string }> = {
  connected: { tone: 'info', text: 'Google is connected. Your contacts are coming in now. Refresh in a minute to see them.' },
  canceled: { tone: 'warn', text: 'Google sign-in was canceled. Nothing was connected.' },
  'needs-contacts': { tone: 'warn', text: 'Google was connected without permission to read contacts. Connect again and leave the contacts boxes ticked.' },
  failed: { tone: 'bad', text: "We couldn't connect Google. Try again, or upload a file instead." },
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never');

export default function MessengerHome() {
  const { loading } = usePortal();
  const api = useMessengerApi();
  const [home, setHome] = useState<Home | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [goal, setGoal] = useState({ goal_ask: '', ideal_person: '', area: '' });
  const [saving, setSaving] = useState<string | null>(null);
  const [editGoal, setEditGoal] = useState(false);
  const [flash, setFlash] = useState<{ tone: 'info' | 'warn' | 'bad'; text: string } | null>(null);
  // Destructive buttons take two clicks: the first arms, the second does it.
  const [armed, setArmed] = useState<string | null>(null);
  const confirmFirst = (key: string, run: () => void) => {
    if (armed === key) {
      setArmed(null);
      run();
    } else setArmed(key);
  };

  const load = useCallback(async () => {
    try {
      const h = await api<Home>('');
      setHome(h);
      setGoal({ goal_ask: h.settings.goal_ask ?? '', ideal_person: h.settings.ideal_person ?? '', area: h.settings.area ?? '' });
      setBlocked(null);
    } catch (e) {
      setBlocked(e instanceof Error ? e.message : 'Could not load.');
    }
  }, [api]);

  useEffect(() => {
    if (!loading) load();
  }, [loading, load]);

  useEffect(() => {
    const g = new URLSearchParams(window.location.search).get('google');
    if (g && GOOGLE_BANNERS[g]) setFlash(GOOGLE_BANNERS[g]);
  }, []);

  async function saveGoal() {
    setSaving('goal');
    try {
      const r = await api<{ rescored: number }>('', { method: 'PATCH', body: JSON.stringify(goal) });
      setFlash({ tone: 'info', text: r.rescored ? `Saved. ${r.rescored.toLocaleString()} people re-ranked for this goal.` : 'Saved.' });
      setEditGoal(false);
      await load();
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not save.' });
    } finally {
      setSaving(null);
    }
  }

  async function connectGoogle() {
    setSaving('google');
    try {
      const { url } = await api<{ url: string }>('/google/start', { method: 'POST' });
      window.location.href = url;
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not start Google sign-in.' });
      setSaving(null);
    }
  }

  async function syncGoogle(id: string) {
    setSaving(`sync:${id}`);
    try {
      const r = await api<{ added: number; merged: number; removed: number }>('/google/sync', { method: 'POST', body: JSON.stringify({ connectionId: id }) });
      setFlash({ tone: 'info', text: `Synced: ${r.added} new, ${r.merged} updated or merged, ${r.removed} removed.` });
      await load();
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Sync failed.' });
    } finally {
      setSaving(null);
    }
  }

  async function disconnect(id: string, deleteData: boolean) {
    setSaving(`disconnect:${id}`);
    try {
      const r = await api<{ removed: number }>(`/google?id=${id}${deleteData ? '&deleteData=1' : ''}`, { method: 'DELETE' });
      setFlash({ tone: 'info', text: deleteData ? `Google disconnected. ${r.removed.toLocaleString()} people it brought in were removed.` : 'Google disconnected. The people it brought in are still on your list.' });
      await load();
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not disconnect.' });
    } finally {
      setSaving(null);
    }
  }

  async function removeImport(id: string) {
    setSaving(`import:${id}`);
    try {
      const r = await api<{ removed: number; kept: number }>(`/imports?id=${id}`, { method: 'DELETE' });
      setFlash({ tone: 'info', text: `Upload removed: ${r.removed.toLocaleString()} people deleted, ${r.kept.toLocaleString()} kept because another source has them too.` });
      await load();
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not remove that upload.' });
    } finally {
      setSaving(null);
    }
  }

  async function setStaffAccess(on: boolean) {
    setSaving('staff');
    try {
      await api('', { method: 'PATCH', body: JSON.stringify({ staff_access: on }) });
      await load();
    } catch (e) {
      setFlash({ tone: 'bad', text: e instanceof Error ? e.message : 'Could not save.' });
    } finally {
      setSaving(null);
    }
  }

  if (blocked) {
    return (
      <>
        <PageHeader eyebrow="Messenger Lab" title="Everyone you know," accent="in one list" />
        <EmptyState title="Not open yet" body={blocked} />
      </>
    );
  }
  if (!home) {
    return (
      <>
        <PageHeader eyebrow="Messenger Lab" title="Everyone you know," accent="in one list" />
        <div className="h-40 animate-pulse bg-p-card" aria-label="Loading" />
      </>
    );
  }

  const s = home.summary;
  const places = Object.values(s.sources).filter((n) => n > 0).length;
  const ro = home.preview;
  const google = home.connections.find((c) => c.provider === 'google');
  const g = home.settings;
  const goalSet = Boolean(g.goal_ask || g.ideal_person || g.area);
  const goalLine = [g.goal_ask, g.ideal_person && `from ${g.ideal_person}`, g.area && `in ${g.area}`].filter(Boolean).join(' ');

  return (
    <>
      <PageHeader
        eyebrow="Messenger Lab"
        title="Everyone you know,"
        accent="in one list"
        subtitle="Connect the places you know people. We merge the duplicates, suggest who to ask first and tell you why. Nobody is messaged from here yet."
      />
      <MessengerTabs here="home" />

      {ro && (
        <div className="mb-6">
          <Notice tone="warn">Staff preview, read-only. This client turned on staff access, and this visit is recorded.</Notice>
        </div>
      )}
      {flash && (
        <div className="mb-6">
          <Notice tone={flash.tone}>{flash.text}</Notice>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="People" value={s.total.toLocaleString()} sub={s.total ? `from ${places} ${places === 1 ? 'place' : 'places'}` : 'Add a source below'} />
        <StatCard label="Warm" value={s.groups.warm.toLocaleString()} sub="Know you" />
        <StatCard label="Sorted" value={s.sorted.toLocaleString()} sub={`${s.unsorted.toLocaleString()} to go, no need to finish`} />
        <StatCard label="Possible duplicates" value={s.suggestions.toLocaleString()} sub="For you to confirm" />
      </div>
      <div className="mt-6 flex flex-wrap gap-3">
        {!ro && (
          <Link href="/portal/messenger/setup" className={`${primaryBtn} !px-7 !py-4 !text-[15px]`}>
            {s.total > 0 ? 'Add more in 2 minutes' : 'Set up in 2 minutes'}
          </Link>
        )}
        {s.total > 0 && (
          <>
            <Link href="/portal/messenger/approve" className={ro ? primaryBtn : quietBtn}>
              Approve the top 20
            </Link>
            <Link href="/portal/messenger/sort" className={quietBtn}>
              Sort the best matches
            </Link>
            <Link href="/portal/messenger/people" className={quietBtn}>
              See everyone
            </Link>
          </>
        )}
      </div>

      {/* 1. Goal */}
      <Card className="mt-10 p-6 md:p-8">
        <p className="portal-label text-p-brandink">Step 1</p>
        {goalSet && !editGoal ? (
          <p className="mt-3 text-lg text-p-ink">
            <span className="font-semibold">Your goal:</span> {goalLine}
            {!ro && (
              <button type="button" className="ml-3 text-base text-p-ink/70 underline underline-offset-4 hover:text-p-ink" onClick={() => setEditGoal(true)}>
                Edit
              </button>
            )}
          </p>
        ) : (
          <>
            <h2 className="mt-2 text-xl font-bold text-p-ink">What are you asking for?</h2>
            <p className="mt-2 max-w-2xl text-p-ink/75">This ranks your list. Someone who matches the person you describe moves to the top.</p>
            <div className="mt-6 grid gap-5 md:grid-cols-3">
              <label>
                <span className="portal-label block !text-[12px] text-p-ink/70">The ask</span>
                <input className={`${inputClass} mt-2`} value={goal.goal_ask} disabled={ro} placeholder="Referrals" onChange={(e) => setGoal({ ...goal, goal_ask: e.target.value })} />
              </label>
              <label>
                <span className="portal-label block !text-[12px] text-p-ink/70">The ideal person</span>
                <input className={`${inputClass} mt-2`} value={goal.ideal_person} disabled={ro} placeholder="Business owners, realtors" onChange={(e) => setGoal({ ...goal, ideal_person: e.target.value })} />
              </label>
              <label>
                <span className="portal-label block !text-[12px] text-p-ink/70">City or area</span>
                <input className={`${inputClass} mt-2`} value={goal.area} disabled={ro} placeholder="Las Vegas" onChange={(e) => setGoal({ ...goal, area: e.target.value })} />
              </label>
            </div>
            {!ro && (
              <button type="button" className={`${primaryBtn} mt-6`} disabled={saving === 'goal'} onClick={saveGoal}>
                {saving === 'goal' ? 'Saving…' : 'Save goal'}
              </button>
            )}
          </>
        )}
      </Card>

      {/* 2. Sources */}
      <h2 className="mt-12 text-xl font-bold text-p-ink">Step 2: Connect where you know people</h2>
      <p className="mt-2 max-w-2xl text-p-ink/75">The easiest way is the <Link href="/portal/messenger/setup" className="underline underline-offset-4">2-minute setup</Link>. These are the same options, all on one page.</p>
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Card className="p-6">
          <p className="portal-label text-p-ink">Google</p>
          <p className="mt-2 text-sm text-p-ink/75">Saved contacts, plus people you&apos;ve emailed but never saved. Covers Android phones that sync. About a minute.</p>
          {google ? (
            <div className="mt-4 space-y-3 text-sm">
              <p className="text-p-ink">
                {google.account_email ?? 'Connected'} · last sync {when(google.last_sync_at)}
              </p>
              {google.error && <Notice tone="warn">{google.error}</Notice>}
              {!ro && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={quietBtn} disabled={Boolean(saving)} onClick={() => syncGoogle(google.id)}>
                    {saving === `sync:${google.id}` ? 'Syncing…' : 'Sync now'}
                  </button>
                  {google.status === 'error' && (
                    <button type="button" className={quietBtn} disabled={Boolean(saving)} onClick={connectGoogle}>
                      Reconnect
                    </button>
                  )}
                  <button type="button" className={quietBtn} disabled={Boolean(saving)} onClick={() => disconnect(google.id, false)}>
                    Disconnect
                  </button>
                  <button type="button" className={`${quietBtn} !text-p-bad`} disabled={Boolean(saving)} onClick={() => confirmFirst(`wipe:${google.id}`, () => disconnect(google.id, true))}>
                    {armed === `wipe:${google.id}` ? 'Click again to delete them' : 'Disconnect and delete its people'}
                  </button>
                </div>
              )}
            </div>
          ) : home.google.available ? (
            !ro && (
              <button type="button" className={`${primaryBtn} mt-4`} disabled={saving === 'google'} onClick={connectGoogle}>
                {saving === 'google' ? 'Opening Google…' : 'Connect Google'}
              </button>
            )
          ) : (
            <p className="mt-4 text-sm text-p-ink/60">Coming soon. Upload a file for now.</p>
          )}
          <p className="mt-4 text-xs text-p-ink/55">Read-only access to contacts. We never ask for your inbox or your password.</p>
        </Card>

        <Card className="p-6">
          <p className="portal-label text-p-ink">iPhone contacts</p>
          <p className="mt-2 text-sm text-p-ink/75">
            On your iPhone: open Contacts, tap Lists, press and hold All Contacts, tap Export, then Done, then Save to Files. Open this page on your phone and choose that file. About two minutes.
          </p>
          <p className="mt-2 text-sm text-p-ink/60">On a Mac: Contacts, select all, File, Export, Export vCard.</p>
          <p className="mt-2 text-sm text-p-ink/60">If your iPhone syncs with Google, connecting Google covers it.</p>
          <div className="mt-4">{!ro && <Upload onDone={load} />}</div>
        </Card>

        <Card className="p-6">
          <p className="portal-label text-p-ink">Spreadsheet or LinkedIn</p>
          <p className="mt-2 text-sm text-p-ink/75">
            Any CSV: a client list, an event sign-up sheet, Outlook, or LinkedIn&apos;s Connections.csv (Settings, Data privacy, Get a copy of your data, Connections).
          </p>
          <div className="mt-4">{!ro && <Upload onDone={load} />}</div>
        </Card>
      </div>

      {home.imports.length > 0 && (
        <Card className="mt-6 p-6">
          <p className="portal-label text-p-ink">What came in</p>
          <ul className="mt-4 divide-y divide-p-line">
            {home.imports.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span className="text-p-ink">
                  {i.label ?? SOURCE_LABELS[i.source]} <span className="text-p-ink/55">· {when(i.created_at)}</span>
                </span>
                <span className="text-p-ink/70">
                  {i.status === 'running' ? 'In progress' : i.status === 'failed' ? <span className="text-p-bad">Failed</span> : `${i.added} new · ${i.merged} merged · ${i.skipped} skipped`}
                </span>
                {!ro && i.source !== 'google' && (
                  <button type="button" className="text-p-ink/60 underline-offset-4 hover:text-p-bad hover:underline" disabled={Boolean(saving)} onClick={() => confirmFirst(`import:${i.id}`, () => removeImport(i.id))}>
                    {saving === `import:${i.id}` ? 'Removing…' : armed === `import:${i.id}` ? 'Click again to remove its people' : 'Remove'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Privacy */}
      <Card className="mt-10 p-6">
        <p className="portal-label text-p-ink">Your list is private</p>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-p-ink/75">
          Only you and your team can see these people. We never use them for anyone else, never sell or share them, and nothing here goes to an AI model.
          Removing an upload or disconnecting Google takes its people back out. You can download your list or delete all of it at any time.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
          <span className="text-p-ink">
            PodLab staff access: <strong>{home.settings.staff_access ? 'on' : 'off'}</strong>
          </span>
          {!ro && (
            <button type="button" className={quietBtn} disabled={saving === 'staff'} onClick={() => setStaffAccess(!home.settings.staff_access)}>
              {home.settings.staff_access ? 'Turn off' : 'Let PodLab help with my list'}
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-p-ink/55">When it&apos;s on, staff can view your list, never change it, and every visit is recorded.</p>
        {!ro && <ListControls onDeleted={load} />}
      </Card>
    </>
  );
}
