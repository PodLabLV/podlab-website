'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePortal } from '@/lib/portal-data';
import { PageHeader, EmptyState } from '@/components/portal/Shared';
import DeliveredList, { useDelivered } from '@/components/portal/DeliveredList';
import StudioDayCard from '@/components/portal/StudioDayCard';
import { loadScriptIndex } from '@/lib/portal/browser';
import { groupScripts, isWaitingOnClient } from '@/lib/portal/scripts';
import type { ProductionPayload } from '@/lib/production';
import { brandGaps, type BrandPayload } from '@/lib/portal/brand';

interface NextStep {
  href: string;
  kicker: string;
  title: string;
  detail?: string;
}

const Arrow = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/**
 * What is waiting on the client elsewhere in the portal: scripts to approve,
 * cuts to watch, and gaps in their brand kit. Both are best-effort; a module that isn't live yet adds nothing.
 */
function useWaitingOnClient(token: string | null): NextStep[] {
  const [steps, setSteps] = useState<NextStep[]>([]);
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const headers = { Authorization: `Bearer ${token}` };
    // All three at once: each is a second or two, and they don't depend on each other.
    const scripts = loadScriptIndex()
      .then(({ scripts }): NextStep[] => {
        const mine = scripts.filter((x) => !x.held_for && isWaitingOnClient(x.status));
        if (!mine.length) return [];
        // One line for the lot: they're read together, a shoot at a time.
        const packs = groupScripts(mine);
        return [
          {
            href: packs.length === 1 ? `/portal/scripts/pack/${packs[0].key}` : '/portal/scripts',
            kicker: 'Waiting on your approval',
            title: mine.length === 1 ? mine[0].title : `${mine.length} scripts are ready to read`,
            detail: 'Read them on one page, leave notes on any line, and approve them so we can shoot.',
          },
        ];
      })
      .catch((): NextStep[] => []); // Scripts not live yet.
    const cuts = fetch('/api/portal/production', { headers, cache: 'no-store' })
      .then(async (res): Promise<NextStep[]> => {
        if (!res.ok) return [];
        const data = (await res.json()) as ProductionPayload;
        const ready = data.boards.flatMap((b) => b.cards).filter((c) => c.videoUrl && !c.done);
        if (!ready.length) return [];
        return [
          {
            href: '/portal/production',
            kicker: 'Ready to watch',
            title: ready.length === 1 ? ready[0].title : `${ready.length} cuts are ready to watch`,
            detail: 'Pause on any moment to leave a timestamped note for the editor.',
          },
        ];
      })
      .catch((): NextStep[] => []); // Production not linked yet.
    const brand = fetch('/api/portal/brand', { headers, cache: 'no-store' })
      .then(async (res): Promise<NextStep[]> => {
        if (!res.ok) return [];
        const { brand } = (await res.json()) as { brand: BrandPayload };
        const gaps = brand.ready ? brandGaps(brand) : [];
        return gaps.length ? [{ href: '/portal/brand', kicker: 'Your brand', title: gaps[0], detail: 'Your editors need your logo, colors and fonts to brand your videos.' }] : [];
      })
      .catch((): NextStep[] => []); // Brand page not live yet.
    Promise.all([scripts, cuts, brand]).then((found) => {
      if (!cancelled) setSteps(found.flat());
    });
    return () => {
      cancelled = true;
    };
  }, [token]);
  return steps;
}

export default function PortalDashboard() {
  const { loading, error, client, assets, actionItems, intakeItems, answers, viewerEmail, isStaff, accessToken } =
    usePortal();
  const waiting = useWaitingOnClient(accessToken);
  const delivered = useDelivered(accessToken);

  if (loading) {
    return <p className="portal-label !text-[12px] text-p-ink/70">Loading your portal</p>;
  }

  if (error) {
    return (
      <EmptyState
        title="Something went wrong"
        body={`We could not load your portal. ${error}`}
        cta={{ label: 'Email PodLab', href: 'mailto:info@podlablv.com' }}
      />
    );
  }

  if (!client) {
    // Team members land here when they sign in on the client door by mistake.
    if (isStaff || viewerEmail?.toLowerCase().endsWith('@podlablv.com')) {
      return (
        <>
          <PageHeader eyebrow="PodLab team" title="This is the" accent="client side." />
          <EmptyState
            title="No client record on this account"
            body="The PodLab Portal is what clients see. Your pipeline, deals and referrals live in the CRM."
            cta={{ label: 'Open the CRM', href: 'https://crm.podlablv.com' }}
          />
          {isStaff && (
            <a
              href="/portal/clients"
              className="portal-label mt-6 inline-flex items-center gap-3 border border-p-line px-5 py-3 !text-[13px] text-p-ink/85 transition hover:border-p-brandink hover:text-p-brandink"
            >
              Invite clients to the portal →
            </a>
          )}
        </>
      );
    }
    return (
      <>
        <PageHeader eyebrow="PodLab Portal" title="Your portal is" accent="being set up." />
        <EmptyState
          title="Almost ready"
          body="Your account is active but we have not finished loading your workspace. This usually takes less than a day. Reach out if you were expecting to see something here."
          cta={{ label: 'Email PodLab', href: 'mailto:info@podlablv.com' }}
        />
      </>
    );
  }

  const firstName = client.first_name || client.business_name;
  const openActions = actionItems.filter((i) => i.status !== 'done');
  const answered = intakeItems.filter((i) => (answers[i.id] ?? '').trim() !== '').length;

  // What the client should do next, most important first.
  const steps: NextStep[] = [...waiting];
  for (const a of assets.filter((x) => !x.held_for && (x.status || '').toLowerCase() === 'in review').slice(0, 2)) {
    steps.push({ href: '/portal/deliverables', kicker: 'Ready for your review', title: a.title, detail: 'Approve it, or leave notes on what should change.' });
  }
  if (intakeItems.length > 0 && answered < intakeItems.length) {
    steps.push({
      href: '/portal/intake',
      kicker: 'From you',
      title: answered === 0 ? 'Start your intake' : 'Finish your intake',
      detail: `${answered} of ${intakeItems.length} answered. It saves as you type.`,
    });
  }
  if (client.document_url) {
    steps.push({
      href: '/portal/document',
      kicker: 'Ready to read',
      title: 'Your Clarity Document',
      detail: 'Read it and flag anything you want changed.',
    });
  }
  if (openActions[0]) {
    steps.push({
      href: '/portal/actions',
      kicker: 'Action item',
      title: openActions[0].title,
      detail: openActions.length > 1 ? `${openActions.length - 1} more after this one.` : undefined,
    });
  }
  return (
    <div>
      <PageHeader
        eyebrow={[client.business_name, client.plan_label].filter(Boolean).join(' · ')}
        title="Welcome back,"
        accent={`${firstName}.`}
      />

      {client.welcome_note && (
        <p className="-mt-4 mb-10 max-w-3xl border-l-2 border-p-brandink pl-5 text-lg leading-relaxed text-p-ink/90">
          {client.welcome_note}
        </p>
      )}

      {/* ELITE only, until the Studio Day is booked; renders nothing otherwise. */}
      <StudioDayCard className="mt-2" />

      {steps.length === 0 && (
        <section className="mt-10 border border-p-line bg-p-card p-6">
          <span className="portal-label block text-p-brandink">Nothing waiting on you</span>
          <p className="mt-2 text-lg text-p-ink/85">We&apos;re working. You&apos;ll get an email the moment something needs your eyes.</p>
        </section>
      )}

      {steps.length > 0 && (
        <section className="mt-10">
          <span className="portal-label block text-p-brandink">Waiting on you</span>
          <ul className="mt-4 divide-y divide-p-line border-y border-p-line">
            {steps.map((s, i) => (
              <li key={s.href + s.title}>
                <Link href={s.href} className="group flex items-center gap-5 py-5 transition hover:bg-p-ink/[0.02]">
                  <span className="portal-label w-6 shrink-0 !text-[13px] text-p-ink/65">{String(i + 1).padStart(2, '0')}</span>
                  <span className="min-w-0 flex-1">
                    <span className="portal-label block !text-[12px] text-p-ink/70">{s.kicker}</span>
                    <span className="mt-1.5 block text-xl font-semibold text-p-ink transition group-hover:text-p-brandink">{s.title}</span>
                    {s.detail && <span className="mt-1 block text-base text-p-ink/75">{s.detail}</span>}
                  </span>
                  <span className="shrink-0 text-p-ink/65 transition group-hover:translate-x-1 group-hover:text-p-brandink">
                    <Arrow />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-12">
        <span className="portal-label block text-p-brandink">Delivered</span>
        <div className="mt-4">
          <DeliveredList limit={8} preloaded={delivered} />
        </div>
      </section>
    </div>
  );
}
