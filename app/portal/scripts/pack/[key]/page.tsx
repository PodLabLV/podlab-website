'use client';

/**
 * One shoot's scripts on one page: read down, note any line, approve each, or
 * approve everything that has no open notes in one go.
 */

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { usePortal, formatDate } from '@/lib/portal-data';
import { PageHeader, EmptyState } from '@/components/portal/Shared';
import ScriptReview from '@/components/portal/ScriptReview';
import { loadScriptIndex, portalCall, type ScriptIndexData } from '@/lib/portal/browser';
import { formatRuntime, groupScripts, isWaitingOnClient } from '@/lib/portal/scripts';

const primaryBtn =
  'portal-label inline-flex items-center justify-center gap-3 bg-p-brand px-5 py-3 !text-[13px] text-black transition hover:bg-p-pop disabled:cursor-not-allowed disabled:opacity-40';
const ghostBtn =
  'portal-label inline-flex items-center justify-center gap-3 border border-p-line px-5 py-3 !text-[13px] text-p-ink/85 transition hover:border-p-brandink hover:text-p-brandink disabled:cursor-not-allowed disabled:opacity-40';

export default function ScriptPackPage() {
  const params = useParams();
  const key = String(params?.key ?? '');
  const { loading: portalLoading, client } = usePortal();
  const [data, setData] = useState<ScriptIndexData | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const reload = useCallback(async () => setData(await loadScriptIndex()), []);
  useEffect(() => {
    if (client) reload();
  }, [client, reload]);

  if (portalLoading || (client && !data)) {
    return <p className="portal-label !text-[12px] text-p-ink/70">Loading scripts</p>;
  }

  const pack = data ? groupScripts(data.scripts).find((p) => p.key === key) : undefined;
  if (!client || !data || !pack) {
    return (
      <>
        <PageHeader eyebrow="Scripts & Revisions" title="Scripts not found" />
        <EmptyState title="Nothing here" body="These scripts don't exist or aren't on your account." cta={{ label: 'All scripts', href: '/portal/scripts' }} />
      </>
    );
  }

  const currentVersion = (scriptId: string, versionNo: number) => data.versions.find((v) => v.script_id === scriptId && v.version_no === versionNo);
  const waiting = pack.scripts.filter((s) => !s.held_for && isWaitingOnClient(s.status));
  // A script with an open note is a conversation, not a yes: those are approved one by one.
  const clean = waiting.filter((s) => !data.openNotes.some((n) => n.script_id === s.id));
  const withNotes = waiting.length - clean.length;
  const seconds = pack.scripts.reduce((n, s) => n + (currentVersion(s.id, s.current_version)?.runtime_seconds ?? 0), 0);
  const who = [client.first_name, client.last_name].filter(Boolean).join(' ') || client.business_name;

  async function approveAll() {
    setBusy(true);
    setErr(null);
    setFlash(null);
    let done = 0;
    try {
      for (const s of clean) {
        const v = currentVersion(s.id, s.current_version);
        if (!v) continue;
        await portalCall('/api/portal/scripts/approve', 'POST', { versionId: v.id });
        done++;
      }
      setFlash(`${done} script${done === 1 ? '' : 's'} approved and locked.`);
    } catch (e) {
      setErr(`${done} approved, then it stopped: ${e instanceof Error ? e.message : 'something went wrong'}. Try again for the rest.`);
    } finally {
      setConfirming(false);
      setBusy(false);
      await reload();
      setRefreshKey((k) => k + 1);
    }
  }

  return (
    <>
      <Link href="/portal/scripts" className="portal-label mb-6 inline-flex items-center gap-2 !text-[12px] text-p-ink/70 transition hover:text-p-brandink">
        <span aria-hidden="true">←</span> All scripts
      </Link>

      <PageHeader
        eyebrow={pack.shootDate ? 'Shoot day' : 'Scripts'}
        title={pack.shootDate ? `Your scripts for ${formatDate(pack.shootDate)}` : `Scripts from ${formatDate(pack.day)}`}
        subtitle={`${pack.scripts.length} script${pack.scripts.length === 1 ? '' : 's'}${seconds ? `, about ${formatRuntime(seconds)} to read out loud` : ''}. Read down the page, add a note on any line, and approve what's right. What you approve is locked, and it's what goes on the teleprompter.`}
      />

      {/* Jump list: where you are in the pack, and what's still yours. */}
      <ol className="-mt-4 mb-10 divide-y divide-p-line border-y border-p-line">
        {pack.scripts.map((s, i) => (
          <li key={s.id}>
            <a href={`#script-${s.id}`} className="group flex items-center gap-4 py-2.5 transition hover:bg-p-ink/[0.02]">
              <span className="portal-label w-6 shrink-0 !text-[12px] text-p-ink/65">{String(i + 1).padStart(2, '0')}</span>
              <span className="min-w-0 flex-1 text-base font-medium text-p-ink transition group-hover:text-p-brandink">{s.title}</span>
              <span className={`portal-label shrink-0 !text-[11px] ${isWaitingOnClient(s.status) && !s.held_for ? 'text-p-warn' : 'text-p-ink/65'}`}>
                {isWaitingOnClient(s.status) && !s.held_for ? 'Your review' : (s.status || '').toLowerCase() === 'approved' ? 'Approved' : s.status}
              </span>
            </a>
          </li>
        ))}
      </ol>

      <div className="space-y-12">
        {pack.scripts.map((s) => (
          <section key={s.id}>
            <ScriptReview scriptId={s.id} embedded refreshKey={refreshKey} onChanged={reload} />
          </section>
        ))}
      </div>

      <div className="mt-12 border border-p-line bg-p-card p-6">
        <span className="portal-label block text-p-brandink">All of them</span>
        {err && (
          <p role="alert" className="mt-4 border-l-2 border-red-500 bg-red-500/5 px-4 py-3 text-base text-red-300">
            {err}
          </p>
        )}
        {flash && (
          <p role="status" className="mt-4 border-l-2 border-p-brandink bg-p-brand/5 px-4 py-3 text-base text-p-ink/90">
            {flash}
          </p>
        )}
        {waiting.length === 0 ? (
          <p className="mt-3 text-lg text-p-ink/85">Nothing here is waiting on you.</p>
        ) : clean.length === 0 ? (
          <p className="mt-3 text-lg text-p-ink/85">
            Every script still waiting has notes on it. Send the notes or approve each one above.
          </p>
        ) : !confirming ? (
          <>
            <p className="mt-3 text-lg text-p-ink/85">
              Happy with {clean.length === 1 ? 'the one' : `all ${clean.length}`} without notes? Approve {clean.length === 1 ? 'it' : 'them'} in one go.
              {withNotes > 0 ? ` The ${withNotes} with notes stay${withNotes === 1 ? 's' : ''} open.` : ''}
            </p>
            <button onClick={() => setConfirming(true)} disabled={busy} className={`${primaryBtn} mt-5`}>
              Approve {clean.length} script{clean.length === 1 ? '' : 's'}
            </button>
          </>
        ) : (
          <>
            <p className="mt-3 text-lg text-p-ink/85">
              Lock {clean.length} script{clean.length === 1 ? '' : 's'} as {who}? We record who approved each one and when.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button onClick={approveAll} disabled={busy} className={primaryBtn}>
                {busy ? 'Recording' : 'Yes, approve'}
              </button>
              <button onClick={() => setConfirming(false)} disabled={busy} className={ghostBtn}>
                Not yet
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
