'use client';

// One-tap approve: the 20 best matches nobody has sorted yet, each with the
// reason and the suggested group. Untick anyone who looks wrong, then approve
// the rest in one tap. The full 25-at-a-time sort is one link away.

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { approvalBatches, shortReason } from '@/lib/messenger/approve';
import { GROUP_LABELS } from '@/lib/messenger/suggest';
import { useMessengerApi, type PersonListItem } from '@/components/portal/messenger/ui';

const TOP = 20;

const bigBtn =
  'flex min-h-[60px] w-full items-center justify-center bg-p-brand px-6 py-4 text-center text-[19px] font-bold text-black transition hover:bg-p-pop disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:min-w-[18rem]';
const quietBig =
  'flex min-h-[56px] w-full items-center justify-center border-2 border-p-line px-6 py-3 text-center text-[18px] font-semibold text-p-ink transition hover:border-p-brandink sm:w-auto';

export default function ApprovePage() {
  const { loading } = usePortal();
  const api = useMessengerApi();
  const [people, setPeople] = useState<PersonListItem[] | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [q, home] = await Promise.all([api<{ people: PersonListItem[]; remaining: number }>(`/queue?size=${TOP}`), api<{ preview: boolean }>('')]);
      setPeople(q.people);
      setRemaining(q.remaining);
      setPreview(home.preview);
      setUnticked(new Set());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    }
  }, [api]);

  useEffect(() => {
    if (!loading) load();
  }, [loading, load]);

  const toggle = (id: string) =>
    setUnticked((u) => {
      const n = new Set(u);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  async function approve() {
    if (!people) return;
    setBusy(true);
    setError(null);
    try {
      const batches = approvalBatches(people, unticked);
      for (const b of batches) await api('/people', { method: 'PATCH', body: JSON.stringify({ ids: b.ids, group: b.group }) });
      setApproved(batches.reduce((n, b) => n + b.ids.length, 0));
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (error && !people) {
    return (
      <Wrap>
        <h1 className="text-[30px] font-bold text-p-ink">Not open yet</h1>
        <p className="mt-4 text-[19px] text-p-ink/85">{error}</p>
      </Wrap>
    );
  }
  if (!people) {
    return (
      <Wrap>
        <div className="h-40 animate-pulse bg-p-card" aria-label="Loading" />
      </Wrap>
    );
  }

  if (approved !== null) {
    return (
      <Wrap>
        <h1 className="text-[30px] font-bold leading-tight text-p-ink sm:text-[36px]">Done. {approved} approved.</h1>
        <p className="mt-4 text-[19px] leading-relaxed text-p-ink/85">That&apos;s all you need to do today. Nobody has been messaged. We&apos;ll be in touch about the next step.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <button type="button" className={bigBtn} onClick={() => { setApproved(null); setPeople(null); load(); }}>
            Show me 20 more
          </button>
          <Link href="/portal/messenger" className={quietBig}>
            I&apos;m done for now
          </Link>
        </div>
      </Wrap>
    );
  }

  if (!people.length) {
    return (
      <Wrap>
        <h1 className="text-[30px] font-bold text-p-ink">Nobody to check right now</h1>
        <p className="mt-4 text-[19px] text-p-ink/85">Everyone on your list is already sorted, or your list is empty.</p>
        <div className="mt-8">
          <Link href="/portal/messenger/setup" className={bigBtn}>
            Add my contacts
          </Link>
        </div>
      </Wrap>
    );
  }

  const count = people.length - unticked.size;

  return (
    <Wrap>
      {preview && <p className="mb-6 border-l-2 border-p-warn bg-p-card px-4 py-3 text-[17px] text-p-ink">Staff preview, read-only. Buttons are off.</p>}
      <h1 className="text-[30px] font-bold leading-tight text-p-ink sm:text-[36px]">Here are the {people.length} people we&apos;d ask first</h1>
      <p className="mt-4 text-[19px] leading-relaxed text-p-ink/85">
        If someone shouldn&apos;t be here, tap them to take the tick off. Then tap the green button. Nobody gets a message from this.
      </p>
      {error && <p role="alert" className="mt-6 border-l-2 border-p-bad bg-p-card px-4 py-3 text-[18px] text-p-bad">{error}</p>}

      <ul className="mt-8 space-y-3">
        {people.map((p) => {
          const on = !unticked.has(p.id);
          return (
            <li key={p.id}>
              <label className={`flex min-h-[72px] cursor-pointer items-start gap-4 border-2 bg-p-card px-4 py-4 transition ${on ? 'border-p-brandink' : 'border-p-line opacity-60'}`}>
                <input type="checkbox" checked={on} disabled={preview} onChange={() => toggle(p.id)} className="mt-1 h-7 w-7 shrink-0 accent-[#2add1b]" />
                <span className="min-w-0">
                  <span className="block text-[20px] font-semibold text-p-ink">{p.display_name}</span>
                  <span className="mt-1 block text-[17px] leading-snug text-p-ink/80">{shortReason(p)}</span>
                  <span className="mt-1 block text-[16px] text-p-ink/65">Goes in: {GROUP_LABELS[p.suggested_group]}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="sticky bottom-0 -mx-4 mt-8 border-t border-p-line bg-p-paper/95 px-4 py-4 backdrop-blur">
        <button type="button" className={bigBtn} disabled={preview || busy || count === 0} onClick={approve}>
          {busy ? 'Saving…' : count === people.length ? 'Looks right, approve' : `Looks right, approve ${count}`}
        </button>
      </div>
      <p className="mt-6 text-[17px] text-p-ink/75">
        {remaining > people.length && <>{(remaining - people.length).toLocaleString()} more after these. </>}
        <Link href="/portal/messenger/sort" className="underline underline-offset-4 hover:text-p-ink">
          Let me go through them
        </Link>
      </p>
    </Wrap>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-xl">{children}</div>;
}
