'use client';

import Link from 'next/link';
import { useCallback, type ReactNode } from 'react';
import { usePortal } from '@/lib/portal-data';
import { GROUP_LABELS, type Group } from '@/lib/messenger/suggest';

export const inputClass =
  'w-full border border-p-line bg-p-paper px-4 py-3 text-[16px] text-p-ink placeholder:text-p-ink/50 focus:border-p-brandink focus:outline-none';
export const primaryBtn =
  'portal-label bg-p-brand px-5 py-3 !text-[13px] text-black transition hover:bg-p-pop disabled:cursor-not-allowed disabled:opacity-40';
export const quietBtn =
  'portal-label border border-p-line px-4 py-2.5 !text-[12px] text-p-ink transition hover:border-p-ink disabled:cursor-not-allowed disabled:opacity-40';

export interface PersonListItem {
  id: string;
  display_name: string;
  first_name: string | null;
  last_name: string | null;
  company: string | null;
  title: string | null;
  city: string | null;
  region: string | null;
  phones: string[];
  emails: string[];
  profile_links: string[];
  sources: string[];
  closeness: 'close' | 'know' | 'barely' | null;
  flags: string[];
  tags: string[];
  last_contact_at: string | null;
  suggested_group: Group;
  suggested_reason: string;
  fit_score: number;
  fit_reason: string;
  sort_group: Group | null;
  sorted_at: string | null;
}

export const SOURCE_LABELS: Record<string, string> = {
  google: 'Google',
  vcf: 'Phone contacts',
  csv: 'Spreadsheet',
  linkedin: 'LinkedIn',
};

/** fetch() for /api/portal/messenger/*, with the session token. Throws the server's own message. */
export function useMessengerApi() {
  const { accessToken } = usePortal();
  return useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      if (!accessToken) throw new Error('Signing you in…');
      const r = await fetch(`/api/portal/messenger${path}`, {
        ...init,
        cache: 'no-store',
        headers: { Authorization: `Bearer ${accessToken}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...(init.headers ?? {}) },
      });
      const j = (await r.json().catch(() => ({}))) as T & { error?: string };
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
      return j;
    },
    [accessToken],
  );
}

const GROUP_TONE: Record<Group, string> = {
  warm: 'border-p-brandink text-p-brandink',
  cold: 'border-p-line text-p-ink/80',
  review: 'border-p-warn text-p-warn',
  dnc: 'border-p-bad text-p-bad',
};

export function GroupBadge({ group, suggested = false }: { group: Group; suggested?: boolean }) {
  return (
    <span className={`portal-label inline-flex items-center border px-2 py-0.5 !text-[11px] ${GROUP_TONE[group]}`}>
      {suggested ? `Suggested: ${GROUP_LABELS[group]}` : GROUP_LABELS[group]}
    </span>
  );
}

export function MessengerTabs({ here }: { here: 'home' | 'sort' | 'people' }) {
  const tabs = [
    { key: 'home', href: '/portal/messenger', label: 'Sources' },
    { key: 'sort', href: '/portal/messenger/sort', label: 'Sort' },
    { key: 'people', href: '/portal/messenger/people', label: 'Everyone' },
  ] as const;
  return (
    <nav aria-label="Messenger Lab" className="mb-8 flex gap-1 border-b border-p-line">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === here ? 'page' : undefined}
          className={`portal-label -mb-px border-b-2 px-4 py-3 !text-[12px] ${t.key === here ? 'border-p-brandink text-p-ink' : 'border-transparent text-p-ink/60 hover:text-p-ink'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode }) {
  const t = tone === 'bad' ? 'border-p-bad text-p-bad' : tone === 'warn' ? 'border-p-warn text-p-ink' : 'border-p-line text-p-ink/80';
  return <p className={`border-l-2 bg-p-card px-4 py-3 text-sm leading-relaxed ${t}`}>{children}</p>;
}

export function whereLine(p: Pick<PersonListItem, 'title' | 'company' | 'city' | 'region'>): string {
  const work = [p.title, p.company].filter(Boolean).join(' at ');
  const place = [p.city, p.region].filter(Boolean).join(', ');
  return [work, place].filter(Boolean).join(' · ');
}
