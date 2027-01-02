'use client';

// Messenger Lab setup: one question or one step per screen, big and calm, for
// people who find phones tiring. Pick a phone, follow the pictures, done.
// Everything goes through the same import route as the Sources page.

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePortal } from '@/lib/portal-data';
import { parseVcf } from '@/lib/messenger/vcf';
import { hasContactPicker, pickerContacts, type PickedContact } from '@/lib/messenger/picker';
import type { Contact, SourceKind } from '@/lib/messenger/normalize';
import { useMessengerApi } from '@/components/portal/messenger/ui';
import { sendContacts } from '@/components/portal/messenger/send';
import { DoneThenSave, HoldAllContacts, OpenContacts, TapLists } from '@/components/portal/messenger/PhoneMock';

type Screen =
  | 'phone'
  | 'unsure'
  | 'iphone1'
  | 'iphone2'
  | 'iphone3'
  | 'iphone4'
  | 'iphoneFile'
  | 'android'
  | 'androidFile'
  | 'google'
  | 'googleWait'
  | 'sending'
  | 'done'
  | 'problem';

interface Home {
  summary: { total: number };
  connections: Array<{ provider: string }>;
  google: { available: boolean };
  preview: boolean;
}

const MAX_BYTES = 25 * 1024 * 1024;

const bigBtn =
  'flex min-h-[60px] w-full items-center justify-center bg-p-brand px-6 py-4 text-center text-[19px] font-bold text-black transition hover:bg-p-pop disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto sm:min-w-[18rem]';
const choiceBtn =
  'flex min-h-[64px] w-full items-center justify-between border-2 border-p-line bg-p-card px-6 py-4 text-left text-[20px] font-semibold text-p-ink transition hover:border-p-brandink';
const backBtn = 'flex min-h-[56px] items-center px-2 text-[18px] text-p-ink/75 underline underline-offset-4 hover:text-p-ink';

// Where each screen sits in its path, for the "Step 2 of 6" line.
const STEP: Partial<Record<Screen, [number, number]>> = {
  iphone1: [2, 6],
  iphone2: [3, 6],
  iphone3: [4, 6],
  iphone4: [5, 6],
  iphoneFile: [6, 6],
  android: [2, 2],
  androidFile: [2, 2],
  google: [2, 2],
};

const GOOGLE_BACK: Record<string, string> = {
  canceled: 'Google sign-in was stopped before it finished. Nothing was connected.',
  'needs-contacts': 'Google was connected, but without permission to see your contacts. Try again and leave the contacts boxes ticked.',
  failed: "We couldn't connect Google that time.",
};

export default function MessengerSetup() {
  const { loading } = usePortal();
  const api = useMessengerApi();
  const [home, setHome] = useState<Home | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>('phone');
  const [history, setHistory] = useState<Screen[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [found, setFound] = useState(0);
  const [problem, setProblem] = useState<string>('');
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const h = await api<Home>('');
      setHome(h);
      return h;
    } catch (e) {
      setBlocked(e instanceof Error ? e.message : 'Could not load.');
      return null;
    }
  }, [api]);

  useEffect(() => {
    if (!loading) load();
  }, [loading, load]);

  useEffect(() => {
    setPicker(hasContactPicker(navigator, window));
    const g = new URLSearchParams(window.location.search).get('google');
    if (g === 'connected') setScreen('googleWait');
    else if (g && GOOGLE_BACK[g]) {
      setProblem(GOOGLE_BACK[g]);
      setScreen('problem');
    }
  }, []);

  // Google copies contacts in the background: check the count for a minute.
  useEffect(() => {
    if (screen !== 'googleWait' || loading) return;
    let stop = false;
    let last = -1;
    (async () => {
      for (let i = 0; i < 15 && !stop; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const h = await load();
        const n = h?.summary.total ?? 0;
        if (n > 0 && n === last) break;
        last = n;
      }
      if (!stop) {
        setFound(Math.max(last, 0));
        setScreen('done');
      }
    })();
    return () => {
      stop = true;
    };
  }, [screen, loading, load]);

  const go = (s: Screen) => {
    setHistory((h) => [...h, screen]);
    setScreen(s);
    window.scrollTo({ top: 0 });
  };
  const back = () => {
    const prev = history[history.length - 1];
    if (!prev) return;
    setScreen(prev);
    setHistory(history.slice(0, -1));
    window.scrollTo({ top: 0 });
  };

  async function send(source: SourceKind, label: string, contacts: Contact[], rows: number, skipped: number) {
    if (!contacts.length) {
      setProblem("We didn't find anyone in that. Go back and try again, or email info@podlablv.com and we'll help.");
      return go('problem');
    }
    go('sending');
    try {
      await sendContacts(api, { source, label, contacts, rows, skipped }, (done, total) => setProgress({ done, total }));
      const h = await load();
      setFound(h?.summary.total ?? contacts.length);
      setScreen('done');
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setScreen('problem');
    }
  }

  async function pickFile(f: File | undefined) {
    if (file.current) file.current.value = '';
    if (!f) return;
    if (f.size > MAX_BYTES) {
      setProblem('That file is too big for this screen. Email info@podlablv.com and we will help.');
      return go('problem');
    }
    const text = await f.text();
    if (!/\.vcf$|\.vcard$/i.test(f.name) && !/^BEGIN:VCARD/im.test(text.slice(0, 2000))) {
      setProblem("That isn't a contacts file. Go back a step and choose the file you saved from Contacts.");
      return go('problem');
    }
    const r = parseVcf(text);
    await send('vcf', f.name, r.contacts, r.cards, r.skipped);
  }

  async function sharePhone() {
    setBusy(true);
    try {
      const nav = navigator as Navigator & { contacts: { select: (props: string[], opts: { multiple: boolean }) => Promise<PickedContact[]> } };
      const picked = await nav.contacts.select(['name', 'email', 'tel'], { multiple: true });
      if (!picked.length) return;
      const r = pickerContacts(picked);
      // The phone's own contacts, sent the same way as a contacts file.
      await send('vcf', 'Android contacts', r.contacts, picked.length, r.skipped);
    } catch {
      setProblem("Your phone didn't share the contacts. Try again, or use Google instead.");
      go('problem');
    } finally {
      setBusy(false);
    }
  }

  async function connectGoogle() {
    setBusy(true);
    try {
      const { url } = await api<{ url: string }>('/google/start', { method: 'POST', body: JSON.stringify({ from: 'setup' }) });
      window.location.href = url;
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not open Google.');
      go('problem');
      setBusy(false);
    }
  }

  if (blocked) {
    return (
      <Shell>
        <Title>Not open yet</Title>
        <Body>{blocked}</Body>
      </Shell>
    );
  }
  if (!home) {
    return (
      <Shell>
        <div className="h-40 animate-pulse bg-p-card" aria-label="Loading" />
      </Shell>
    );
  }

  const ro = home.preview;
  const step = STEP[screen];
  const googleOn = home.connections.some((c) => c.provider === 'google');
  const fileInput = (
    <input ref={file} id="setup-file" type="file" accept=".vcf,.vcard,text/vcard,text/x-vcard" className="sr-only" disabled={ro} onChange={(e) => pickFile(e.target.files?.[0])} />
  );
  const chooseFile = (
    <label htmlFor="setup-file" className={`${bigBtn} cursor-pointer ${ro ? 'pointer-events-none opacity-40' : ''}`}>
      Choose that file
    </label>
  );
  const canGoBack = history.length > 0 && !['sending', 'done', 'googleWait'].includes(screen);

  return (
    <Shell>
      {ro && <p className="mb-6 border-l-2 border-p-warn bg-p-card px-4 py-3 text-[17px] text-p-ink">Staff preview, read-only. Buttons are off.</p>}
      <p className="portal-label !text-[13px] text-p-brandink" aria-live="polite">
        {screen === 'phone' || screen === 'unsure' ? 'Step 1' : step ? `Step ${step[0]} of ${step[1]}` : 'Messenger Lab'}
      </p>
      {fileInput}

      {screen === 'phone' && (
        <>
          <Title>What phone do you have?</Title>
          <Body>We&apos;ll show you exactly what to tap. It takes about two minutes.</Body>
          <div className="mt-8 space-y-3">
            <button type="button" className={choiceBtn} onClick={() => go('iphone1')}>
              iPhone <span aria-hidden>&rsaquo;</span>
            </button>
            <button type="button" className={choiceBtn} onClick={() => go(picker ? 'android' : home.google.available ? 'google' : 'androidFile')}>
              Android <span aria-hidden>&rsaquo;</span>
            </button>
            <button type="button" className={choiceBtn} onClick={() => go('google')}>
              I use Gmail <span aria-hidden>&rsaquo;</span>
            </button>
            <button type="button" className={choiceBtn} onClick={() => go('unsure')}>
              Not sure <span aria-hidden>&rsaquo;</span>
            </button>
          </div>
        </>
      )}

      {screen === 'unsure' && (
        <>
          <Title>Here&apos;s how to tell</Title>
          <Body>Turn your phone over. If there is an apple on the back, it&apos;s an iPhone. Anything else is an Android.</Body>
          <div className="mt-8 space-y-3">
            <button type="button" className={choiceBtn} onClick={() => go('iphone1')}>
              It&apos;s an iPhone <span aria-hidden>&rsaquo;</span>
            </button>
            <button type="button" className={choiceBtn} onClick={() => go(picker ? 'android' : home.google.available ? 'google' : 'androidFile')}>
              It&apos;s an Android <span aria-hidden>&rsaquo;</span>
            </button>
          </div>
        </>
      )}

      {screen === 'iphone1' && (
        <Picture title="Open your Contacts app" body="Leave this page open. Go to your home screen and tap Contacts. Then come back here." next={() => go('iphone2')}>
          <OpenContacts />
        </Picture>
      )}
      {screen === 'iphone2' && (
        <Picture title="Tap Lists" body="It's in the top left corner of Contacts." next={() => go('iphone3')}>
          <TapLists />
        </Picture>
      )}
      {screen === 'iphone3' && (
        <Picture title="Press and hold All Contacts" body="Keep your finger on All Contacts until a menu opens. Then tap Export." next={() => go('iphone4')}>
          <HoldAllContacts />
        </Picture>
      )}
      {screen === 'iphone4' && (
        <Picture title="Tap Done, then Save to Files" body="Tap Done in the top right. Then tap Save to Files, then Save. Now come back to this page." next={() => go('iphoneFile')}>
          <DoneThenSave />
        </Picture>
      )}
      {screen === 'iphoneFile' && (
        <>
          <Title>Choose the file you just saved</Title>
          <Body>Tap the green button. Tap Choose File, then tap the contacts file. It is usually at the top, under Recents.</Body>
          <div className="mt-8">{chooseFile}</div>
        </>
      )}

      {screen === 'android' && (
        <>
          <Title>Share your contacts</Title>
          <Body>Tap the green button. Your contacts open. Tap Select all at the top, then tap Done.</Body>
          <div className="mt-8">
            <button type="button" className={bigBtn} disabled={ro || busy} onClick={sharePhone}>
              {busy ? 'Opening…' : 'Share my contacts'}
            </button>
          </div>
          <p className="mt-6 text-[17px] text-p-ink/70">Only names, phone numbers and emails. Nobody is messaged.</p>
        </>
      )}

      {screen === 'androidFile' && (
        <>
          <Title>Save your contacts to a file</Title>
          <Body>
            Open your Contacts app. Tap the menu (three lines or three dots), then look for Export, or Manage contacts, then Export. Save the file, come back here, and tap the green button.
          </Body>
          <div className="mt-8">{chooseFile}</div>
          <p className="mt-6 text-[17px] text-p-ink/70">Stuck? Email info@podlablv.com and we&apos;ll walk you through it.</p>
        </>
      )}

      {screen === 'google' && (
        <>
          {googleOn ? (
            <>
              <Title>Google is already connected</Title>
              <Body>Your Gmail contacts are already coming in. You&apos;re all set.</Body>
              <div className="mt-8">
                <Link href="/portal/messenger/approve" className={bigBtn}>
                  See who to ask first
                </Link>
              </div>
            </>
          ) : home.google.available ? (
            <>
              <Title>Sign in with Google</Title>
              <Body>Tap the green button and pick your Gmail account. Google will ask if PodLab can see your contacts. Tap Continue.</Body>
              <div className="mt-8">
                <button type="button" className={bigBtn} disabled={ro || busy} onClick={connectGoogle}>
                  {busy ? 'Opening Google…' : 'Connect Google'}
                </button>
              </div>
              <p className="mt-6 text-[17px] text-p-ink/70">We only see your contacts. Never your emails, never your password.</p>
            </>
          ) : (
            <>
              <Title>Gmail is coming soon</Title>
              <Body>For now, you can copy your contacts straight from your phone.</Body>
              <div className="mt-8 space-y-3">
                <button type="button" className={choiceBtn} onClick={() => go('iphone1')}>
                  I have an iPhone <span aria-hidden>&rsaquo;</span>
                </button>
                <button type="button" className={choiceBtn} onClick={() => go(picker ? 'android' : 'androidFile')}>
                  I have an Android <span aria-hidden>&rsaquo;</span>
                </button>
              </div>
            </>
          )}
        </>
      )}

      {screen === 'googleWait' && (
        <>
          <Title>Google is connected</Title>
          <Body>We&apos;re copying your contacts now. This takes about a minute. Keep this page open.</Body>
          <Bar done={0} total={0} />
        </>
      )}

      {screen === 'sending' && (
        <>
          <Title>Adding your contacts</Title>
          <Body>
            {progress.done.toLocaleString()} of {progress.total.toLocaleString()} done. Keep this page open.
          </Body>
          <Bar done={progress.done} total={progress.total} />
        </>
      )}

      {screen === 'done' && (
        <>
          <Title>{found > 0 ? `Got it. We found ${found.toLocaleString()} ${found === 1 ? 'person' : 'people'}.` : 'Your contacts are still coming in'}</Title>
          <Body>
            {found > 0
              ? 'Next, we show you the people we think you should ask first. You just check the list and tap approve.'
              : 'Give it a few minutes, then come back to this page.'}
          </Body>
          {found > 0 && (
            <div className="mt-8">
              <Link href="/portal/messenger/approve" className={bigBtn}>
                See who to ask first
              </Link>
            </div>
          )}
        </>
      )}

      {screen === 'problem' && (
        <>
          <Title>That didn&apos;t work</Title>
          <Body>{problem}</Body>
          <div className="mt-8">
            <button
              type="button"
              className={bigBtn}
              onClick={() => {
                setHistory([]);
                setScreen('phone');
                window.history.replaceState(null, '', '/portal/messenger/setup');
              }}
            >
              Start again
            </button>
          </div>
        </>
      )}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-p-line pt-4">
        {canGoBack ? (
          <button type="button" className={backBtn} onClick={back}>
            Back
          </button>
        ) : (
          <span />
        )}
        <Link href="/portal/messenger" className="text-[17px] text-p-ink/60 underline underline-offset-4 hover:text-p-ink">
          Other ways to add people
        </Link>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto w-full max-w-xl">{children}</div>;
}

function Title({ children }: { children: ReactNode }) {
  return <h1 className="mt-3 text-[30px] font-bold leading-tight text-p-ink sm:text-[36px]">{children}</h1>;
}

function Body({ children }: { children: ReactNode }) {
  return <p className="mt-4 text-[19px] leading-relaxed text-p-ink/85">{children}</p>;
}

function Picture({ title, body, next, children }: { title: string; body: string; next: () => void; children: ReactNode }) {
  return (
    <>
      <Title>{title}</Title>
      <Body>{body}</Body>
      <div className="mt-8">{children}</div>
      <div className="mt-8">
        <button type="button" className={bigBtn} onClick={next}>
          I did that
        </button>
      </div>
    </>
  );
}

function Bar({ done, total }: { done: number; total: number }) {
  return (
    <div className="mt-8 h-3 w-full overflow-hidden bg-p-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={total ? Math.round((done / total) * 100) : undefined}>
      <div className={`h-3 bg-p-brand transition-all ${total ? '' : 'w-1/3 animate-pulse'}`} style={total ? { width: `${Math.round((done / total) * 100)}%` } : undefined} />
    </div>
  );
}
