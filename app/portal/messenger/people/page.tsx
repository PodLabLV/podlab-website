'use client';

// Everyone on the list, filtered and sorted, plus the possible duplicates the
// system would not merge on its own.

import { useCallback, useEffect, useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { PageHeader, Card, EmptyState } from '@/components/portal/Shared';
import { GROUP_LABELS, type Group } from '@/lib/messenger/suggest';
import { GroupBadge, MessengerTabs, Notice, SOURCE_LABELS, inputClass, primaryBtn, quietBtn, useMessengerApi, whereLine, type PersonListItem } from '@/components/portal/messenger/ui';

interface Filters {
  q: string;
  group: '' | Group;
  sorted: '' | 'yes' | 'no';
  source: string;
  location: string;
  work: string;
  since: string;
  phone: boolean;
  email: boolean;
  tag: string;
  order: 'fit' | 'name' | 'recent';
}

const EMPTY: Filters = { q: '', group: '', sorted: '', source: '', location: '', work: '', since: '', phone: false, email: false, tag: '', order: 'fit' };

interface SuggestionPerson {
  id: string;
  display_name: string;
  company: string | null;
  title: string | null;
  city: string | null;
  phones: string[];
  emails: string[];
  sources: string[];
}
interface Suggestion {
  id: string;
  reason: string;
  a: SuggestionPerson;
  b: SuggestionPerson;
}

const selectClass = 'border border-p-line bg-p-paper px-3 py-2.5 text-sm text-p-ink';

function query(f: Filters, page: number): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) {
    if (typeof v === 'boolean') {
      if (v) p.set(k, '1');
    } else if (v) p.set(k, v);
  }
  p.set('page', String(page));
  p.set('size', '50');
  return p.toString();
}

export default function PeoplePage() {
  const { loading } = usePortal();
  const api = useMessengerApi();
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ people: PersonListItem[]; total: number } | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, sugg] = await Promise.all([
        api<{ people: PersonListItem[]; total: number }>(`/people?${query(filters, page)}`),
        api<{ suggestions: Suggestion[] }>('/suggestions'),
      ]);
      setData(list);
      setSuggestions(sugg.suggestions);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load.');
    }
  }, [api, filters, page]);

  useEffect(() => {
    if (!loading) load();
  }, [loading, load]);

  async function decide(id: string, decision: 'merge' | 'dismiss') {
    setBusy(id);
    try {
      await api('/suggestions', { method: 'POST', body: JSON.stringify({ id, decision }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  async function regroup(id: string, group: Group) {
    setBusy(id);
    try {
      await api('/people', { method: 'PATCH', body: JSON.stringify({ ids: [id], group }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(null);
    }
  }

  const apply = () => {
    setPage(0);
    setFilters(draft);
  };

  if (error && !data) {
    return (
      <>
        <PageHeader eyebrow="Messenger Lab" title="Everyone" />
        <EmptyState title="Not open yet" body={error} />
      </>
    );
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / 50)) : 1;

  return (
    <>
      <PageHeader eyebrow="Messenger Lab" title="Everyone" accent="you know" />
      <MessengerTabs here="people" />
      {error && (
        <div className="mb-6">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}

      {suggestions.length > 0 && (
        <Card className="mb-8 p-6">
          <p className="portal-label text-p-ink">Possible duplicates ({suggestions.length})</p>
          <p className="mt-1 text-sm text-p-ink/70">We only merge on a shared phone or email with a matching name. These need your call.</p>
          <ul className="mt-4 divide-y divide-p-line">
            {suggestions.slice(0, 10).map((s) => (
              <li key={s.id} className="py-4">
                <p className="text-sm text-p-ink/75">{s.reason}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {[s.a, s.b].map((p) => (
                    <div key={p.id} className="border border-p-line p-3 text-sm">
                      <p className="font-semibold text-p-ink">{p.display_name}</p>
                      <p className="text-p-ink/65">{[p.title, p.company, p.city].filter(Boolean).join(' · ')}</p>
                      <p className="text-xs text-p-ink/55">{[...p.phones, ...p.emails].join(', ')}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="button" className={quietBtn} disabled={busy === s.id} onClick={() => decide(s.id, 'merge')}>
                    Merge, same person
                  </button>
                  <button type="button" className={quietBtn} disabled={busy === s.id} onClick={() => decide(s.id, 'dismiss')}>
                    Different people
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-5">
        <form
          className="grid gap-3 md:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <input className={`${inputClass} md:col-span-2`} placeholder="Search names or companies" value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} aria-label="Search" />
          <input className={inputClass} placeholder="Company or job title" value={draft.work} onChange={(e) => setDraft({ ...draft, work: e.target.value })} aria-label="Company or job title" />
          <input className={inputClass} placeholder="City or state" value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })} aria-label="City or state" />
          <select className={selectClass} value={draft.group} onChange={(e) => setDraft({ ...draft, group: e.target.value as Filters['group'] })} aria-label="Group">
            <option value="">Any group</option>
            {(Object.keys(GROUP_LABELS) as Group[]).map((g) => (
              <option key={g} value={g}>
                {GROUP_LABELS[g]}
              </option>
            ))}
          </select>
          <select className={selectClass} value={draft.sorted} onChange={(e) => setDraft({ ...draft, sorted: e.target.value as Filters['sorted'] })} aria-label="Sorted">
            <option value="">Sorted or not</option>
            <option value="yes">Sorted by you</option>
            <option value="no">Not sorted yet</option>
          </select>
          <select className={selectClass} value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value })} aria-label="Source">
            <option value="">Any source</option>
            {Object.entries(SOURCE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm text-p-ink/80">
            Last contact since
            <input type="date" className={selectClass} value={draft.since} onChange={(e) => setDraft({ ...draft, since: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm text-p-ink/80">
            <input type="checkbox" checked={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.checked })} /> Has a phone
          </label>
          <label className="flex items-center gap-2 text-sm text-p-ink/80">
            <input type="checkbox" checked={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.checked })} /> Has an email
          </label>
          <input className={inputClass} placeholder="Tag" value={draft.tag} onChange={(e) => setDraft({ ...draft, tag: e.target.value })} aria-label="Tag" />
          <select className={selectClass} value={draft.order} onChange={(e) => setDraft({ ...draft, order: e.target.value as Filters['order'] })} aria-label="Order">
            <option value="fit">Best match first</option>
            <option value="name">Name</option>
            <option value="recent">Most recent contact</option>
          </select>
          <div className="flex gap-2 md:col-span-4">
            <button type="submit" className={primaryBtn}>
              Show
            </button>
            <button
              type="button"
              className={quietBtn}
              onClick={() => {
                setDraft(EMPTY);
                setFilters(EMPTY);
                setPage(0);
              }}
            >
              Clear
            </button>
          </div>
        </form>
      </Card>

      {!data ? (
        <div className="mt-6 h-40 animate-pulse bg-p-card" aria-label="Loading" />
      ) : data.people.length === 0 ? (
        <div className="mt-6">
          <EmptyState title="Nobody here" body="No one matches these filters. Clear them, or add a source to bring people in." cta={{ label: 'Add a source', href: '/portal/messenger' }} />
        </div>
      ) : (
        <>
          <p className="mt-6 text-sm text-p-ink/70">{data.total.toLocaleString()} people</p>
          <ul className="mt-3 divide-y divide-p-line border border-p-line bg-p-card">
            {data.people.map((p) => {
              const group = p.sort_group ?? p.suggested_group;
              return (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <p className="font-semibold text-p-ink">{p.display_name}</p>
                    <p className="text-sm text-p-ink/65">{whereLine(p) || [...p.emails, ...p.phones].slice(0, 1).join('')}</p>
                    <p className="text-xs text-p-ink/50">
                      {p.sort_group ? 'Sorted by you' : p.suggested_reason} · fit {p.fit_score} · {p.sources.map((s) => SOURCE_LABELS[s] ?? s).join(', ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <GroupBadge group={group} suggested={!p.sort_group} />
                    <select
                      aria-label={`Group for ${p.display_name}`}
                      className={selectClass}
                      value={p.sort_group ?? ''}
                      disabled={busy === p.id}
                      onChange={(e) => e.target.value && regroup(p.id, e.target.value as Group)}
                    >
                      <option value="">Move to…</option>
                      {(Object.keys(GROUP_LABELS) as Group[]).map((g) => (
                        <option key={g} value={g}>
                          {GROUP_LABELS[g]}
                        </option>
                      ))}
                    </select>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex items-center justify-between">
            <button type="button" className={quietBtn} disabled={page === 0} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span className="text-sm text-p-ink/60">
              Page {page + 1} of {pages}
            </span>
            <button type="button" className={quietBtn} disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        </>
      )}
    </>
  );
}
