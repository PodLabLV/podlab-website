import type { ReactNode } from 'react';

// Simple drawn phone screens for the iPhone steps. Not screenshots, no Apple
// artwork: just enough shape to show where to tap, with that spot ringed in
// green.

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="img" aria-label={label} className="mx-auto w-[220px] rounded-[36px] border-[6px] border-neutral-800 bg-neutral-800 shadow-lg">
      <div className="relative h-[400px] overflow-hidden rounded-[30px] bg-white text-neutral-900">
        <div className="mx-auto mt-2 h-[18px] w-[76px] rounded-full bg-neutral-800" aria-hidden />
        <div className="px-3 pt-3">{children}</div>
      </div>
    </div>
  );
}

function Tap({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`relative inline-flex items-center rounded-lg px-1.5 py-0.5 ring-4 ring-[#2add1b] ${className}`}>
      {children}
      <span className="absolute -right-2 -top-2 h-3.5 w-3.5 animate-ping rounded-full bg-[#2add1b]/70" aria-hidden />
      <span className="absolute -right-2 -top-2 h-3.5 w-3.5 rounded-full bg-[#2add1b]" aria-hidden />
    </span>
  );
}

const Row = ({ children, dim = false }: { children: ReactNode; dim?: boolean }) => (
  <div className={`border-b border-neutral-200 py-2 text-[13px] ${dim ? 'text-neutral-400' : ''}`}>{children}</div>
);

function AppIcon({ tone, label, highlight = false }: { tone: string; label: string; highlight?: boolean }) {
  const icon = <span className={`block h-11 w-11 rounded-xl ${tone}`} aria-hidden />;
  return (
    <div className="flex flex-col items-center gap-1">
      {highlight ? (
        <Tap className="!p-0">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-neutral-200" aria-hidden>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="#6b7280">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20c0-4 3.6-6 8-6s8 2 8 6z" />
            </svg>
          </span>
        </Tap>
      ) : (
        icon
      )}
      <span className={`text-[10px] ${highlight ? 'font-bold' : 'text-neutral-500'}`}>{label}</span>
    </div>
  );
}

/** Step: open the Contacts app. */
export function OpenContacts() {
  return (
    <Frame label="A phone home screen with the Contacts app ringed in green">
      <div className="grid grid-cols-4 gap-x-2 gap-y-4 pt-4">
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="" label="Contacts" highlight />
        <AppIcon tone="bg-neutral-200" label="" />
        <AppIcon tone="bg-neutral-200" label="" />
      </div>
      <p className="mt-6 text-center text-[11px] text-neutral-500">It may be inside a folder, or swipe down and type Contacts.</p>
    </Frame>
  );
}

/** Step: tap Lists, top left. */
export function TapLists() {
  return (
    <Frame label="The Contacts list with the word Lists, top left, ringed in green">
      <div className="flex items-center justify-between text-[13px] text-blue-600">
        <Tap>&lsaquo; Lists</Tap>
        <span>+</span>
      </div>
      <p className="mt-3 text-[24px] font-bold">Contacts</p>
      <div className="mt-2 rounded-lg bg-neutral-100 px-2 py-1.5 text-[12px] text-neutral-400">Search</div>
      <div className="mt-2">
        <Row>Ann Baker</Row>
        <Row>Bob Carter</Row>
        <Row>Carla Diaz</Row>
        <Row>Dan Evans</Row>
        <Row>Eva Fischer</Row>
      </div>
    </Frame>
  );
}

/** Step: press and hold All Contacts, then tap Export. */
export function HoldAllContacts() {
  return (
    <Frame label="The Lists screen. All Contacts is pressed and a menu shows Export, ringed in green">
      <p className="text-[24px] font-bold">Lists</p>
      <div className="mt-3 rounded-xl bg-neutral-100 px-3">
        <Row>
          <span className="font-semibold">All Contacts</span>
        </Row>
        <Row dim>iCloud</Row>
      </div>
      <div className="mt-3 w-[160px] rounded-xl bg-white text-[13px] shadow-[0_4px_24px_rgba(0,0,0,0.25)]">
        <div className="border-b border-neutral-200 px-3 py-2 text-neutral-400">Copy</div>
        <div className="px-2 py-2">
          <Tap>Export</Tap>
        </div>
      </div>
      <p className="mt-4 text-center text-[11px] text-neutral-500">Press and hold All Contacts until this menu opens.</p>
    </Frame>
  );
}

/** Step: tap Done, then Save to Files. */
export function DoneThenSave() {
  return (
    <div className="flex flex-wrap justify-center gap-4">
      <Frame label="The export screen with Done, top right, ringed in green">
        <div className="flex items-center justify-between text-[13px] text-blue-600">
          <span>Cancel</span>
          <Tap className="font-bold">Done</Tap>
        </div>
        <p className="mt-4 text-[15px] font-bold">Export</p>
        <Row>Name</Row>
        <Row>Phone</Row>
        <Row>Email</Row>
        <p className="mt-4 text-center text-[11px] text-neutral-500">1. Tap Done</p>
      </Frame>
      <Frame label="The share menu with Save to Files ringed in green">
        <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-neutral-100 px-3 pb-6 pt-3">
          <div className="rounded-xl bg-white px-3">
            <Row dim>Copy</Row>
            <div className="py-2 text-[13px]">
              <Tap>Save to Files</Tap>
            </div>
          </div>
          <p className="mt-3 text-center text-[11px] text-neutral-500">2. Tap Save to Files, then Save</p>
        </div>
      </Frame>
    </div>
  );
}
