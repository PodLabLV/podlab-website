'use client';

// Sorting, 25 at a time, best match first. The prototype's lesson: one by one
// through 4,700 people never finishes. Here the customer takes the top of the
// list, accepts the suggestions in bulk when they look right, and stops
// whenever they like.

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { PageHeader, Card, EmptyState } from '@/components/portal/Shared';
import { GROUP_LABELS, type Group } from '@/lib/messenger/suggest';
import { GroupBadge, MessengerTabs, Notice, SOURCE_LABELS, primaryBtn, quietBtn, useMessengerApi, whereLine, type PersonListItem } from '@/components/portal/messenger/ui';

const CHOICES: Group[] = ['warm', 'cold', 'review', 'dnc'];
const CLOSENESS = [
  { key: 'close', label: 'Know them well' },
  { key: 'know', label: 'Know them' },
  { key: 'barely', label: 'Barely' },
] as const;

export default function SortPage() {
  const { loading } = usePortal();
  const api = useMessengerApi();
  const [batch, setBatch] = useState<PersonListItem[] | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [chosen, setChosen] = useState<Record<string, Group>>({});
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState(0);

  const next = useCallback(
    async (skip: string[] = []) => {
      try {
        const r = await api<{ people: PersonListItem[]; remaining: number }>(`/queue?size=25${skip.length ? `&skip=${skip.join(',')}` : ''}`);
        setBatch(r.people);
        setRemaining(r.remaining);
        setChosen({});
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load.');
      }
    },
    [api],
  );

  useEffect(() => {
    if (!loading) next();
  }, [loading, next]);

  async function choose(id: string, group: Group) {
    setChosen((c) => ({ ...c, [id]: group }));
    try {
      await api('/people', { method: 'PATCH', body: JSON.stringify({ ids: [id], group }) });
      setDoneCount((n) => n + 1);
    } catch (e) {
      setChosen((c) => {
        const { [id]: _drop, ...rest } = c;
        void _drop;
        return rest;
      });
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  async function setCloseness(p: PersonListItem, closeness: PersonListItem['closeness']) {
    try {
      const r = await api<{ person: PersonListItem }>('/people', { method: 'PATCH', body: JSON.stringify({ id: p.id, closeness }) });
      setBatch((b) => b?.map((x) => (x.id === p.id ? { ...x, ...r.person } : x)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  }

  /** Accept the suggestion for everyone in this batch not already chosen. */
  async function acceptAll() {
    if (!batch) return;
    setBusy(true);
    const open = batch.filter((p) => !chosen[p.id]);
    const byGroup = new Map<Group, string[]>();
    for (const p of open) byGroup.set(p.suggested_group, [...(byGroup.get(p.suggested_group) ?? []), p.id]);
    try {
      for (const [group, ids] of byGroup) await api('/people', { method: 'PATCH', body: JSON.stringify({ ids, group }) });
      setDoneCount((n) => n + open.length);
      await next(skipped);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  async function nextBatch() {
    if (!batch) return;
    // Anyone left unchosen is skipped for this session, not sorted.
    const skip = [...skipped, ...batch.filter((p) => !chosen[p.id]).map((p) => p.id)].slice(-200);
    setSkipped(skip);
    await next(skip);
  }

  if (error && !batch) {
    return (
      <>
        <PageHeader eyebrow="Messenger Lab" title="Sort" accent="the best first" />
        <EmptyState title="Not open yet" body={error} />
      </>
    );
  }

  const open = batch?.filter((p) => !chosen[p.id]).length ?? 0;

  return (
    <>
      <PageHeader
        eyebrow="Messenger Lab"
        title="Sort"
        accent="the best first"
        subtitle="Your best matches, 25 at a time. Check the suggestion, change what's wrong, and stop whenever you like. You never have to finish the list."
      />
      <MessengerTabs here="sort" />
      <div className="mb-6">
        <Notice>
          Short on time? <Link href="/portal/messenger/approve" className="font-semibold underline underline-offset-4">Approve the top 20 in one tap</Link>.
        </Notice>
      </div>
      {error && (
        <div className="mb-6">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}

      {!batch ? (
        <div className="h-40 animate-pulse bg-p-card" aria-label="Loading" />
      ) : batch.length === 0 ? (
        <EmptyState
          title={doneCount ? `${doneCount} sorted this session` : 'Nothing to sort'}
          body={skipped.length ? 'You skipped the rest of this round. Come back any time and they will be waiting.' : 'Everyone on your list is sorted, or the list is empty. Add a source to bring more people in.'}
          cta={{ label: 'Back to sources', href: '/portal/messenger' }}
        />
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
            <p className="text-p-ink/75">
              {remaining.toLocaleString()} not sorted yet{doneCount > 0 && <> · {doneCount} sorted this session</>}
            </p>
            <div className="flex gap-3">
              <button type="button" className={primaryBtn} disabled={busy || open === 0} onClick={acceptAll}>
                {busy ? 'Saving…' : `Accept ${open} suggestions`}
              </button>
              <button type="button" className={quietBtn} disabled={busy} onClick={nextBatch}>
                Next 25
              </button>
            </div>
          </div>

          <ul className="space-y-3">
            {batch.map((p) => {
              const picked = chosen[p.id];
              return (
                <li key={p.id}>
                  <Card className={`p-5 ${picked ? 'opacity-60' : ''}`}>
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-lg font-semibold text-p-ink">{p.display_name}</p>
                        {whereLine(p) && <p className="text-sm text-p-ink/70">{whereLine(p)}</p>}
                        <p className="mt-1 text-xs text-p-ink/55">
                          {[p.phones.length && `${p.phones.length} phone`, p.emails.length && `${p.emails.length} email`, p.sources.map((s) => SOURCE_LABELS[s] ?? s).join(', ')]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-right">
                        <GroupBadge group={picked ?? p.suggested_group} suggested={!picked} />
                        <p className="mt-1 text-sm text-p-ink/75">{p.suggested_reason}</p>
                        <p className="mt-1 text-xs text-p-ink/55">
                          Fit {p.fit_score}: {p.fit_reason}
                        </p>
                      </div>
                    </div>
                    <div className="mt-4 flex flex-wrap items-center gap-2">
                      {CHOICES.map((g) => (
                        <button
                          key={g}
                          type="button"
                          aria-pressed={picked === g}
                          onClick={() => choose(p.id, g)}
                          className={`${quietBtn} ${picked === g ? '!border-p-brandink !text-p-brandink' : ''} ${g === 'dnc' ? 'hover:!border-p-bad' : ''}`}
                        >
                          {GROUP_LABELS[g]}
                        </button>
                      ))}
                      <span className="mx-2 hidden h-5 w-px bg-p-line sm:inline-block" aria-hidden />
                      <span className="text-xs text-p-ink/60">How well do you know them?</span>
                      {CLOSENESS.map((c) => (
                        <button
                          key={c.key}
                          type="button"
                          aria-pressed={p.closeness === c.key}
                          onClick={() => setCloseness(p, p.closeness === c.key ? null : c.key)}
                          className={`border px-2.5 py-1 text-xs ${p.closeness === c.key ? 'border-p-brandink text-p-brandink' : 'border-p-line text-p-ink/70 hover:border-p-ink'}`}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" className={primaryBtn} disabled={busy || open === 0} onClick={acceptAll}>
              Accept {open} suggestions
            </button>
            <button type="button" className={quietBtn} disabled={busy} onClick={nextBatch}>
              Next 25
            </button>
          </div>
          <p className="mt-8 text-sm text-p-ink/60">
            Leave anyone you're unsure about. They stay unsorted. <Link href="/portal/messenger/people" className="underline underline-offset-4">See everyone</Link>
          </p>
        </>
      )}
    </>
  );
}
