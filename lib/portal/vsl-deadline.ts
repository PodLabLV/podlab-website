// Free VSL: the intake request and the script-review deadline.
//
// Hiram, 2026-12-02: scripts are due 12 hours before the studio session (not
// 48, because some shoots are booked for the next day). Every email that goes
// out before the shoot says the session time and the due time in plain words.
// Hermes (podlab_vsl_pack_auto.py) decides when to send; this file only holds
// the words. Pure, no imports, so scripts/portal-vsl-deadline.test.ts can run it.

export const REVIEW_HOURS_BEFORE = 12;

const TZ = 'America/Los_Angeles';

/** "Thursday, December 4 at 10:00 AM", in Las Vegas time. Null for a bad date. */
export function formatPT(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: TZ });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
  return `${day} at ${time}`;
}

/** When the scripts are due: 12 hours before the session. */
export function reviewDueAt(shootAt: string): string | null {
  const d = new Date(shootAt);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() - REVIEW_HOURS_BEFORE * 3_600_000).toISOString();
}

export interface DeadlineWords {
  shoot: string;
  due: string;
}

export function deadlineWords(shootAt: string | null | undefined): DeadlineWords | null {
  const shoot = formatPT(shootAt);
  const dueIso = shootAt ? reviewDueAt(shootAt) : null;
  const due = formatPT(dueIso);
  return shoot && due ? { shoot, due } : null;
}

/** The line added to the "scripts ready" email when the session time is known. */
export function scriptsReadyDeadlineLine(w: DeadlineWords): string {
  return (
    `Your studio session is ${w.shoot} (Las Vegas time). ` +
    `Please approve your scripts or leave your notes by ${w.due}, 12 hours before your session, ` +
    'so we have time to make your changes and load the prompter before you arrive.'
  );
}

interface Copy {
  subject: string;
  kicker: string;
  lead: string;
  button: string;
  path: string;
  activity: string;
  primary?: 'intakeUrl';
}

/** First email after a Free VSL shoot is booked: the 22-question intake, plus a portal login. */
export function vslIntakeCopy(w: DeadlineWords | null): Copy {
  const when = w
    ? ` Your studio session is ${w.shoot} (Las Vegas time). Your scripts will be in your portal before then, and they are due back to us by ${w.due}.`
    : '';
  return {
    subject: 'Your studio session is booked. Step one is your intake',
    kicker: 'Session booked',
    lead:
      'Before we write your scripts, we need your answers to 22 short questions about your business, your customers, and what makes you different. ' +
      'It takes about 20 minutes, and your scripts are written from your answers. Please use this email address when you fill it in so your answers reach us.' +
      when,
    button: 'Start your intake',
    path: '/portal',
    activity: 'Studio session booked. Next step: your intake',
    primary: 'intakeUrl',
  };
}

export type DeadlineStage = 'first' | 'final';

/** The two script-review reminders: about 24 hours out, and at the 12-hour deadline. */
export function scriptDeadlineCopy(stage: DeadlineStage, w: DeadlineWords): Copy {
  if (stage === 'final') {
    return {
      subject: 'Your scripts are due now',
      kicker: 'Final reminder',
      lead:
        `Your studio session is ${w.shoot} (Las Vegas time), and your scripts were due by ${w.due}. ` +
        'Please approve them or leave your notes now so we can load the prompter. ' +
        'If something is in the way, reply to this email or write to info@podlablv.com.',
      button: 'Review your scripts',
      path: '/portal/scripts',
      activity: 'Final reminder: scripts due now',
    };
  }
  return {
    subject: `Your scripts are due ${w.due}`,
    kicker: 'Script review',
    lead:
      `Your studio session is ${w.shoot} (Las Vegas time). Your scripts are due by ${w.due}, 12 hours before the session, ` +
      'so we have time to make your changes and load the prompter. Approve the ones that sound like you, and leave a note on any line you want changed.',
    button: 'Review your scripts',
    path: '/portal/scripts',
    activity: `Reminder: scripts due ${w.due}`,
  };
}
