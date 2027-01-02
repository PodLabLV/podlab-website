'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { usePortal } from '@/lib/portal-data';
import type { NavPayload } from '@/app/api/portal/nav/route';
import { viewAsClientId } from '@/lib/portal/view-as';

type ShowKey = keyof NavPayload['show'];
type BadgeKey = keyof NavPayload['badges'];

interface Item {
  href: string;
  label: string;
  /** Hidden when the nav payload says this page has nothing in it yet. */
  show?: ShowKey;
  badge?: BadgeKey;
  done?: keyof NavPayload['done'];
}

interface Group {
  key: string;
  label: string | null;
  items: Item[];
}

// Trimmed 2026-12-09 (Hiram: "it's so sloppy"). Across 16 live clients: Game
// Plan was used by 1, Content Plan by 0, Reports by 0, the Growth Chain check
// by 1 with nothing unlocked for anyone, and Delivery phases sat at 0 while
// cuts were already in review. Those pages still exist at their URLs; they are
// just off the menu. Add one back only when a client asks for it.
// 2027-01-01: Content Plan and Reports are back, for CreativeLab clients only
// (a 'creativelab' row in portal_client_products). Everyone else still never sees them.
const GROUPS: Group[] = [
  {
    key: 'work',
    label: null,
    items: [
      { href: '/portal', label: 'Home' },
      { href: '/portal/production', label: 'Your Videos', show: 'production', badge: 'production' },
      { href: '/portal/content', label: 'Content Plan', show: 'content' },
      { href: '/portal/scripts', label: 'Scripts', show: 'scripts', badge: 'scripts' },
      { href: '/portal/deliverables', label: 'Files to Review', show: 'deliverables', badge: 'deliverables' },
      { href: '/portal/intake', label: 'Intake', show: 'intake', badge: 'intake', done: 'intake' },
      { href: '/portal/actions', label: 'Action Items', show: 'actions', badge: 'actions' },
      { href: '/portal/brand', label: 'Brand', badge: 'brand', done: 'brand' },
      { href: '/portal/document', label: 'Clarity Document', show: 'document' },
      { href: '/portal/reports', label: 'Reports', show: 'reports' },
      { href: '/portal/messenger', label: 'Messenger Lab', show: 'messenger' },
    ],
  },
  {
    key: 'account',
    label: 'Account',
    items: [
      { href: '/portal/invoices', label: 'Invoices', show: 'invoices' },
      { href: '/portal/referrals', label: 'Referrals', show: 'referrals' },
      { href: '/portal/profile', label: 'Profile' },
    ],
  },
];

const Check = ({ size = 10 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
    <path d="M5 12l5 5 9-10" />
  </svg>
);

const Chevron = ({ open }: { open: boolean }) => (
  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

function useNav(): { nav: NavPayload | null; reload: () => void } {
  const { accessToken } = usePortal();
  const pathname = usePathname();
  const [nav, setNav] = useState<NavPayload | null>(null);

  // Starts as soon as there is a token, alongside the page's own data, not after it.
  const reload = useCallback(() => {
    if (!accessToken) return;
    fetch('/api/portal/nav', { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: NavPayload | null) => j && setNav(j))
      .catch(() => {});
  }, [accessToken]);

  // Page changes are when things get done (approved, uploaded, submitted).
  useEffect(reload, [reload, pathname]);
  useEffect(() => {
    window.addEventListener('portal:refresh', reload);
    return () => window.removeEventListener('portal:refresh', reload);
  }, [reload]);

  return { nav, reload };
}

/**
 * Open/closed per sidebar section, remembered per browser. Storage can be
 * blocked (private windows); then sections just start in their default state.
 */
const FOLD_KEY = 'podlab:sidebar-folds';
function useFolds(defaults: Record<string, boolean>): [Record<string, boolean>, (key: string) => void] {
  const [folds, setFolds] = useState<Record<string, boolean>>(defaults);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') as Record<string, boolean>;
      setFolds((f) => ({ ...f, ...saved }));
    } catch {}
  }, []);
  const toggle = useCallback((key: string) => {
    setFolds((f) => {
      const next = { ...f, [key]: !f[key] };
      try {
        localStorage.setItem(FOLD_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  return [folds, toggle];
}

export default function SidebarNav({ isStaff, onNavigate }: { isStaff: boolean; onNavigate: () => void }) {
  const pathname = usePathname();
  const { client } = usePortal();
  const { nav } = useNav();
  const [previewing] = useState(() => Boolean(viewAsClientId()));
  const isActive = (href: string) => (href === '/portal' ? pathname === '/portal' : pathname.startsWith(href));
  // true = folded. Everything starts open; a reader folds what they don't need.
  const [folds, toggleFold] = useFolds({ account: false });

  // Without a payload (staff, or the call failed) everything shows: hiding is a nicety, never a lockout.
  const visible = (i: Item) => !nav || !i.show || nav.show[i.show] || isActive(i.href);
  const groups = [
    ...GROUPS,
    ...(isStaff
      ? [{ key: 'staff', label: 'Staff', items: [{ href: '/portal/clients', label: 'Clients' }, { href: '/portal/potatoes', label: 'Hot potatoes' }] } as Group]
      : []),
  ];

  return (
    <>

      <nav aria-label="Portal" className="flex-1 overflow-y-auto py-4">
        {/* Whose portal this is. In a staff preview it says so, so you always know whose account you're on. */}
        {client && (
          <div className={`mx-4 mb-3 border-l-2 px-3 py-2 ${previewing ? 'border-p-warn bg-p-warn/10' : 'border-p-brandink'}`}>
            {previewing && <p className="portal-label !text-[11px] text-p-warn">Viewing as</p>}
            <p className="break-words text-base font-semibold leading-snug text-p-ink">{client.business_name}</p>
            {[client.first_name, client.last_name].filter(Boolean).join(' ') && (
              <p className="break-words text-sm text-p-ink/70">{[client.first_name, client.last_name].filter(Boolean).join(' ')}</p>
            )}
          </div>
        )}
        {groups.map((g) => {
          const items = g.items.filter(visible);
          if (!items.length) return null;
          const waiting = nav ? items.reduce((n, i) => n + (i.badge ? nav.badges[i.badge] ?? 0 : 0), 0) : 0;
          // The group holding the page you're on never hides it.
          const here = items.some((i) => isActive(i.href));
          const collapsed = Boolean(g.label) && Boolean(folds[g.key]) && !here;
          return (
            <div key={g.key} className={g.label ? 'mt-4' : ''}>
              {g.label && (
                <button
                  onClick={() => toggleFold(g.key)}
                  aria-expanded={!collapsed}
                  className="portal-label flex w-full items-center justify-between gap-2 px-6 pb-1.5 !text-[11px] text-p-ink/65 hover:text-p-ink/80"
                >
                  <span>{g.label}</span>
                  <span className="flex items-center gap-2">
                    {waiting > 0 && <span className="text-p-brandink">{waiting} waiting</span>}
                    <Chevron open={!collapsed} />
                  </span>
                </button>
              )}
              {!collapsed &&
                items.map((item) => {
                  const active = isActive(item.href);
                  const badge = nav && item.badge ? nav.badges[item.badge] ?? 0 : 0;
                  const done = Boolean(nav && item.done && nav.done[item.done]);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center justify-between gap-3 border-l-2 px-6 py-2 text-base transition ${
                        active ? 'border-p-brandink bg-p-brand/[0.06] text-p-ink' : 'border-transparent text-p-ink/75 hover:bg-p-ink/[0.03] hover:text-p-ink'
                      }`}
                    >
                      <span className="font-medium">{item.label}</span>
                      {badge > 0 ? (
                        <span className="portal-label flex h-5 min-w-5 items-center justify-center bg-p-brand px-1.5 !text-[12px] text-black" aria-label={`${badge} waiting on you`}>
                          {badge}
                        </span>
                      ) : done ? (
                        <span className="text-p-brandink" aria-label="Done">
                          <Check />
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
            </div>
          );
        })}
      </nav>
    </>
  );
}
