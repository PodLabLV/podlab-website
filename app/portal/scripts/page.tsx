'use client';

/**
 * Scripts index. The client's own queue comes first: a founder opening this
 * page should see what they are holding up before what we are doing.
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { usePortal, formatDate } from '@/lib/portal-data';
import { PageHeader, EmptyState } from '@/components/portal/Shared';
import { loadScriptIndex, type ScriptIndexData } from '@/lib/portal/browser';
import { formatRuntime, groupScripts, isWaitingOnClient, type ScriptPack } from '@/lib/portal/scripts';

interface PackRowProps {
  pack: ScriptPack;
  data: ScriptIndexData;
}

/** One shoot: a single row to open, with its scripts listed underneath in shoot order. */
function PackRow({ pack, data }: PackRowProps) {
  const seconds = pack.scripts.reduce(
    (n, s) => n + (data.versions.find((v) => v.script_id === s.id && v.version_no === s.current_version)?.runtime_seconds ?? 0),
    0,
  );
  const waiting = pack.scripts.filter((s) => !s.held_for && isWaitingOnClient(s.status)).length;
  const held = pack.scripts.filter((s) => s.held_for).length;
  const meta = [`${pack.scripts.length} script${pack.scripts.length === 1 ? '' : 's'}`, seconds ? `${formatRuntime(seconds)} to read` : null].filter(Boolean);
  return (
    <li>
      <Link href={`/portal/scripts/pack/${pack.key}`} className="group block py-6 transition hover:bg-p-ink/[0.02] sm:px-4">
        <span className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
          <span className="min-w-0 flex-1">
            <span className="portal-label block !text-[12px] text-p-ink/70">{meta.join('  ·  ')}</span>
            <span className="mt-1.5 block text-xl font-semibold text-p-ink transition group-hover:text-p-brandink sm:text-2xl">
              {pack.shootDate ? `Shoot day, ${formatDate(pack.shootDate)}` : `Scripts from ${formatDate(pack.day)}`}
            </span>
          </span>
          <span className={`portal-label shrink-0 border px-3 py-2 !text-[12px] ${waiting ? 'border-p-warn/50 text-p-warn' : 'border-p-brandink/50 text-p-brandink'}`}>
            {waiting ? `${waiting} to review` : held === pack.scripts.length ? 'Awaiting Hiram' : 'Nothing waiting'}
          </span>
          <span className="hidden shrink-0 text-p-ink/65 transition group-hover:translate-x-1 group-hover:text-p-brandink sm:block" aria-hidden="true">
            →
          </span>
        </span>
        <span className="mt-3 block text-base leading-relaxed text-p-ink/70">{pack.scripts.map((s) => s.title).join('  ·  ')}</span>
      </Link>
    </li>
  );
}

export default function ScriptsPage() {
  const { loading: portalLoading, client } = usePortal();
  const [data, setData] = useState<ScriptIndexData | null>(null);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    loadScriptIndex().then((d) => {
      if (!cancelled) setData(d);
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  if (portalLoading || (client && !data)) {
    return <p className="portal-label !text-[12px] text-p-ink/70">Loading scripts</p>;
  }

  if (!client || !data || data.scripts.length === 0) {
    return (
      <>
        <PageHeader eyebrow="Scripts & Revisions" title="Every word," accent="before we shoot it." />
        <EmptyState
          title="No scripts yet"
          body="Every script we write for you lands here: VSLs, hooks, FAQ videos. You read it, leave a note on any line, and approve it when it's right. Nothing gets filmed until you have."
          cta={{ label: 'Email PodLab', href: 'mailto:info@podlablv.com' }}
        />
      </>
    );
  }

  const packs = groupScripts(data.scripts);
  // Held rows only reach this page in staff view-as; they aren't waiting on the client.
  const waiting = data.scripts.filter((s) => !s.held_for && isWaitingOnClient(s.status)).length;

  return (
    <>
      <PageHeader
        eyebrow="Scripts & Revisions"
        title="Every word,"
        accent="before we shoot it."
        subtitle={
          waiting > 0
            ? `${waiting} script${waiting === 1 ? ' is' : 's are'} waiting on you. Open a shoot to read all of its scripts on one page, then approve them together.`
            : 'Nothing is waiting on you. The moment a script is ready to read, it shows up here and on your dashboard.'
        }
      />
      <ul className="divide-y divide-p-line border-y border-p-line">
        {packs.map((p) => (
          <PackRow key={p.key} pack={p} data={data} />
        ))}
      </ul>
    </>
  );
}
