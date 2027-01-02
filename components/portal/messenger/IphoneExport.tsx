'use client';

import { useEffect, useState, type ReactNode } from 'react';

// A looping, drawn animation of exporting iPhone contacts to a file, with the
// same steps written out underneath. Drawn shapes only: no screenshots, no
// Apple artwork. The current step is highlighted as the animation plays; tap a
// step to jump to it. With reduced motion it doesn't autoplay.

export const IPHONE_STEPS = [
  'Open the Contacts app.',
  'If you see your list of names, tap the back arrow in the top left. Now you see Lists.',
  'Press and hold your finger on All Contacts for about 2 seconds, until Export pops up. A quick tap won\u2019t work.',
  'Tap Export. Then tap the blue check mark in the top right.',
  'Tap Save to Files.',
  'Tap the blue Save button in the top right. Then come back to this page.',
];

/** The step people get stuck on, shown once more in bold. */
export const HOLD_STEP = 2;

const W = 208;
const TICK = 450;
const TICKS = 8; // per scene: 0-2 look, 3-4 finger moves, 5 tap, 6-7 result
const REST = { x: W / 2, y: 370 };

interface Scene {
  step: number; // index into IPHONE_STEPS
  target: { x: number; y: number };
  hold?: boolean;
  label: string;
  draw: (t: number) => ReactNode;
}

const Row = ({ y, children, dim = false, bold = false }: { y: number; children: ReactNode; dim?: boolean; bold?: boolean }) => (
  <div className={`absolute inset-x-3 border-b border-neutral-200 py-2 text-[13px] ${dim ? 'text-neutral-400' : ''} ${bold ? 'font-semibold' : ''}`} style={{ top: y }}>
    {children}
  </div>
);

const ListsScreen = ({ menu = false }: { menu?: boolean }) => (
  <>
    <div className="absolute inset-x-3 flex items-center justify-between text-[12px]" style={{ top: 36 }}>
      <span className="rounded-full bg-neutral-100 px-2.5 py-1">Edit</span>
      <span className="text-[14px] font-bold">Lists</span>
      <span className="rounded-full bg-neutral-100 px-2.5 py-1">Add List</span>
    </div>
    <div className="absolute inset-x-3 flex justify-between rounded-xl bg-neutral-100 px-3 py-2.5 text-[13px] font-semibold" style={{ top: 76 }}>
      <span>All Contacts</span>
      <span className="font-normal text-neutral-400">812 ›</span>
    </div>
    <p className="absolute left-4 text-[12px] text-neutral-400" style={{ top: 126 }}>iCloud</p>
    <div className="absolute inset-x-3 flex justify-between rounded-xl bg-neutral-100 px-3 py-2.5 text-[13px]" style={{ top: 146 }}>
      <span>All iCloud</span>
      <span className="text-neutral-400">812 ›</span>
    </div>
    <div className="absolute inset-x-3 flex justify-between rounded-xl bg-neutral-100 px-3 py-2.5 text-[13px]" style={{ top: 196 }}>
      <span>Other Known</span>
      <span className="text-neutral-400">2 ›</span>
    </div>
    {menu && <Menu />}
  </>
);

const NAMES = ['Ann Baker', 'Bob Carter', 'Carla Diaz', 'Dan Evans', 'Eva Fischer', 'Frank Gomez'];

const SCENES: Scene[] = [
  {
    step: 0,
    target: { x: 82, y: 134 },
    label: 'A home screen. A finger taps the Contacts app.',
    draw: () => (
      <>
        {Array.from({ length: 12 }, (_, i) => {
          const c = i % 4;
          const r = Math.floor(i / 4);
          const contacts = i === 5;
          return (
            <div key={i} className="absolute flex w-10 flex-col items-center gap-1" style={{ left: 16 + c * 46, top: 50 + r * 66 }}>
              {contacts ? (
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-300">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="#6b7280" aria-hidden>
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 20c0-4 3.6-6 8-6s8 2 8 6z" />
                  </svg>
                </span>
              ) : (
                <span className="block h-10 w-10 rounded-xl bg-neutral-200" />
              )}
              <span className={`text-[9px] ${contacts ? 'font-bold text-neutral-900' : 'text-transparent'}`}>Contacts</span>
            </div>
          );
        })}
      </>
    ),
  },
  {
    step: 1,
    target: { x: 25, y: 47 },
    label: 'The list of names. A finger taps the back arrow in the top left.',
    draw: () => (
      <>
        <span className="absolute left-3 flex h-7 w-7 items-center justify-center rounded-full bg-neutral-100 text-[16px]" style={{ top: 33 }}>
          ‹
        </span>
        <p className="absolute inset-x-0 text-center text-[14px] font-bold" style={{ top: 38 }}>
          Contacts
        </p>
        {NAMES.map((n, i) => (
          <Row key={n} y={76 + i * 34}>
            {n}
          </Row>
        ))}
      </>
    ),
  },
  {
    step: 2,
    target: { x: 70, y: 93 },
    hold: true,
    label: 'The Lists screen. A finger presses and holds All Contacts until Export pops up.',
    draw: (t) => <ListsScreen menu={t >= 7} />,
  },
  {
    step: 3,
    target: { x: 70, y: 150 },
    label: 'Export has popped up under All Contacts. A finger taps Export.',
    draw: () => <ListsScreen menu />,
  },
  {
    step: 3,
    target: { x: 186, y: 47 },
    label: 'The Share Contacts screen. A finger taps the blue check mark in the top right.',
    draw: () => (
      <>
        <p className="absolute left-3 text-[13px] font-bold" style={{ top: 40 }}>
          Share 812 Contacts
        </p>
        <span className="absolute right-3 flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-[14px] font-bold text-white" style={{ top: 33 }}>
          ✓
        </span>
        {['Photo', 'First name', 'Last name', 'Job title', 'Phone', 'Email'].map((f, i) => (
          <Row key={f} y={76 + i * 34}>
            <span className="flex items-center gap-2">
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-blue-600 text-[9px] text-white">✓</span>
              {f}
            </span>
          </Row>
        ))}
      </>
    ),
  },
  {
    step: 4,
    target: { x: 88, y: 330 },
    label: 'A share menu slides up. A finger taps Save to Files.',
    draw: () => (
      <>
        <div className="absolute inset-0 bg-neutral-900/20" />
        <div className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-neutral-100 px-3 pt-3" style={{ top: 170 }}>
          <div className="flex items-center gap-2 rounded-xl bg-white p-2 text-[12px] font-semibold">
            <span className="block h-7 w-6 rounded bg-neutral-200" /> All Contacts
          </div>
          <div className="mt-3 flex justify-between px-1">
            {['AirDrop', 'Messages', 'Mail'].map((n) => (
              <span key={n} className="flex flex-col items-center gap-1 text-[9px] text-neutral-500">
                <span className="block h-10 w-10 rounded-full bg-neutral-300" />
                {n}
              </span>
            ))}
          </div>
          <div className="mt-3 flex gap-5 px-1">
            <span className="flex flex-col items-center gap-1 text-[9px] text-neutral-500">
              <span className="block h-10 w-10 rounded-full bg-neutral-300" />
              Note
            </span>
            <span className="flex flex-col items-center gap-1 text-[9px] font-bold text-neutral-900">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2" aria-hidden>
                  <path d="M3 7h6l2 2h10v10H3z" />
                </svg>
              </span>
              Save to Files
            </span>
          </div>
        </div>
      </>
    ),
  },
  {
    step: 5,
    target: { x: 182, y: 47 },
    label: 'The iCloud Drive screen. A finger taps the blue Save button, and a check mark shows it saved.',
    draw: (t) => (
      <>
        <span className="absolute left-3 flex h-7 w-7 items-center justify-center rounded-full bg-neutral-100 text-[16px]" style={{ top: 33 }}>
          ‹
        </span>
        <p className="absolute left-12 text-[13px] font-bold" style={{ top: 39 }}>
          iCloud Drive
        </p>
        <span className="absolute right-3 rounded-full bg-blue-600 px-3 py-1 text-[12px] font-bold text-white" style={{ top: 35 }}>
          Save
        </span>
        <div className="absolute inset-x-3 grid grid-cols-3 gap-3" style={{ top: 86 }}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="mx-auto block h-12 w-10 rounded bg-neutral-100" />
          ))}
        </div>
        <div className="absolute inset-x-3 flex items-center gap-2 rounded-xl bg-neutral-100 p-2 text-[12px]" style={{ top: 340 }}>
          <span className="block h-7 w-6 rounded bg-neutral-200" /> All Contacts
        </div>
        {t >= 6 && (
          <div className="absolute inset-x-6 flex flex-col items-center gap-2 rounded-2xl bg-white py-5 shadow-[0_4px_24px_rgba(0,0,0,0.2)]" style={{ top: 200 }}>
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#2add1b] text-[20px] font-bold text-black">✓</span>
            <span className="text-[13px] font-semibold">Saved</span>
          </div>
        )}
      </>
    ),
  },
];

function Menu() {
  return (
    <div className="absolute left-10 flex w-[120px] items-center gap-2 rounded-full bg-white px-4 py-2.5 text-[13px] font-semibold shadow-[0_4px_24px_rgba(0,0,0,0.25)]" style={{ top: 132 }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M12 3v12M7 8l5-5 5 5M5 14v6h14v-6" />
      </svg>
      Export
    </div>
  );
}

const firstSceneOf = (step: number) => SCENES.findIndex((s) => s.step === step);

export default function IphoneExport() {
  const [scene, setScene] = useState(0);
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setPlaying(false);
      setTick(TICKS - 1);
    }
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setTick((t) => {
        if (t + 1 < TICKS) return t + 1;
        setScene((s) => (s + 1) % SCENES.length);
        return 0;
      });
    }, TICK);
    return () => clearInterval(id);
  }, [playing]);

  const s = SCENES[scene];
  const moving = tick >= 3;
  const tapping = s.hold ? tick >= 3 && tick <= 6 : tick === 5;
  const finger = moving ? s.target : REST;

  function jump(step: number) {
    setScene(firstSceneOf(step));
    setTick(playing ? 0 : TICKS - 1);
  }

  return (
    <div>
      <div role="img" aria-label={s.label} className="mx-auto w-[220px] rounded-[36px] border-[6px] border-neutral-800 bg-neutral-800 shadow-lg">
        <div className="relative h-[400px] overflow-hidden rounded-[30px] bg-white text-neutral-900" style={{ width: W }}>
          <div className="absolute left-1/2 top-2 z-10 h-[18px] w-[76px] -translate-x-1/2 rounded-full bg-neutral-800" aria-hidden />
          <div key={scene} className="absolute inset-0 motion-safe:animate-[messenger-fade_250ms_ease-out]">
            {s.draw(tick)}
          </div>
          {/* the finger */}
          <span
            aria-hidden
            className="pointer-events-none absolute z-20 rounded-full border-2 border-neutral-700/60 bg-neutral-500/35 transition-all duration-700 ease-out"
            style={{
              width: 30,
              height: 30,
              left: finger.x - 15,
              top: finger.y - 15,
              opacity: moving ? 1 : 0,
              transform: tapping ? 'scale(0.8)' : 'scale(1)',
            }}
          />
          {s.hold && tick >= 3 && tick <= 6 && (
            <span aria-hidden className="absolute z-30 rounded-full bg-neutral-900 px-2.5 py-1 text-[11px] font-semibold text-white" style={{ left: s.target.x + 18, top: s.target.y - 30 }}>
              Keep holding
            </span>
          )}
          {tapping && (
            <span
              aria-hidden
              className={`pointer-events-none absolute z-10 rounded-full border-4 border-[#2add1b] ${s.hold ? '' : 'motion-safe:animate-ping'}`}
              style={{
                width: s.hold ? 24 + (tick - 2) * 14 : 38,
                height: s.hold ? 24 + (tick - 2) * 14 : 38,
                left: s.target.x - (s.hold ? 12 + (tick - 2) * 7 : 19),
                top: s.target.y - (s.hold ? 12 + (tick - 2) * 7 : 19),
                transition: 'all 400ms ease-out',
              }}
            />
          )}
        </div>
      </div>

      <div className="mt-4 flex justify-center gap-3">
        <button
          type="button"
          onClick={() => jump((s.step + IPHONE_STEPS.length - 1) % IPHONE_STEPS.length)}
          className="min-h-[44px] border border-p-line px-4 text-[16px] text-p-ink"
        >
          Back
        </button>
        <button type="button" onClick={() => setPlaying((p) => !p)} className="min-h-[44px] min-w-[96px] border border-p-line px-4 text-[16px] font-semibold text-p-ink">
          {playing ? 'Pause' : 'Play'}
        </button>
        <button type="button" onClick={() => jump((s.step + 1) % IPHONE_STEPS.length)} className="min-h-[44px] border border-p-line px-4 text-[16px] text-p-ink">
          Next
        </button>
      </div>

      <ol className="mt-6 space-y-2">
        {IPHONE_STEPS.map((text, i) => {
          const on = i === s.step;
          return (
            <li key={text}>
              <button
                type="button"
                onClick={() => jump(i)}
                aria-current={on ? 'step' : undefined}
                className={`flex w-full items-start gap-3 border-l-4 px-3 py-2 text-left text-[18px] leading-snug transition-colors ${
                  on ? 'border-p-brand bg-p-card font-semibold text-p-ink' : 'border-transparent text-p-ink/75'
                }`}
              >
                <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[15px] font-bold ${on ? 'bg-p-brand text-black' : 'bg-p-line text-p-ink'}`}>
                  {i + 1}
                </span>
                <span>
                  {text}
                  {i === HOLD_STEP && (
                    <span className="mt-1 block text-[15px] font-semibold text-p-brandink">This is the tricky part: hold, don&apos;t tap.</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
