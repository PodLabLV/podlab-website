// Free VSL intake request + script-review deadline copy (lib/portal/vsl-deadline.ts).
//
//   npm run test:vsldeadline

import assert from 'node:assert/strict';
import { test as t } from 'node:test';
import {
  REVIEW_HOURS_BEFORE,
  deadlineWords,
  formatPT,
  reviewDueAt,
  scriptDeadlineCopy,
  scriptsReadyDeadlineLine,
  vslIntakeCopy,
} from '@/lib/portal/vsl-deadline';

// Fri Dec 5 2026, 1:00 PM in Las Vegas.
const SHOOT = '2026-12-05T21:00:00Z';

t('due 12 hours before the session, in Las Vegas time', () => {
  assert.equal(REVIEW_HOURS_BEFORE, 12);
  assert.equal(reviewDueAt(SHOOT), '2026-12-05T09:00:00.000Z');
  assert.equal(formatPT(SHOOT), 'Saturday, December 5 at 1:00 PM');
  assert.deepEqual(deadlineWords(SHOOT), { shoot: 'Saturday, December 5 at 1:00 PM', due: 'Saturday, December 5 at 1:00 AM' });
  // A morning shoot is due the evening before.
  assert.deepEqual(deadlineWords('2026-12-10T17:00:00Z'), {
    shoot: 'Thursday, December 10 at 9:00 AM',
    due: 'Wednesday, December 9 at 9:00 PM',
  });
  // Calendly / Postgres offsets parse the same way.
  assert.equal(formatPT('2026-12-05T13:00:00-08:00'), 'Saturday, December 5 at 1:00 PM');
});

t('bad or missing session time gives no deadline words', () => {
  assert.equal(deadlineWords(null), null);
  assert.equal(deadlineWords(''), null);
  assert.equal(deadlineWords('not a date'), null);
  assert.equal(reviewDueAt('nope'), null);
});

t('scripts-ready line states the session and the due time', () => {
  const line = scriptsReadyDeadlineLine(deadlineWords('2026-12-10T17:00:00Z')!);
  assert.match(line, /Thursday, December 10 at 9:00 AM/);
  assert.match(line, /by Wednesday, December 9 at 9:00 PM, 12 hours before your session/);
});

t('intake email: intake button, session named when known', () => {
  const w = deadlineWords(SHOOT);
  const c = vslIntakeCopy(w);
  assert.equal(c.primary, 'intakeUrl');
  assert.match(c.lead, /22 short questions/);
  assert.match(c.lead, /Saturday, December 5 at 1:00 PM/);
  assert.doesNotMatch(vslIntakeCopy(null).lead, /studio session is/);
});

t('first and final deadline reminders', () => {
  const w = deadlineWords(SHOOT)!;
  const first = scriptDeadlineCopy('first', w);
  assert.equal(first.subject, 'Your scripts are due Saturday, December 5 at 1:00 AM');
  assert.equal(first.path, '/portal/scripts');
  const final = scriptDeadlineCopy('final', w);
  assert.equal(final.subject, 'Your scripts are due now');
  assert.match(final.lead, /info@podlablv\.com/);
});

t('client copy has no em dash and no emoji', () => {
  const w = deadlineWords(SHOOT)!;
  const all = [
    scriptsReadyDeadlineLine(w),
    ...Object.values(vslIntakeCopy(w)),
    ...Object.values(vslIntakeCopy(null)),
    ...Object.values(scriptDeadlineCopy('first', w)),
    ...Object.values(scriptDeadlineCopy('final', w)),
  ].join('\n');
  assert.doesNotMatch(all, /—/);
  assert.doesNotMatch(all, /\p{Extended_Pictographic}/u);
});
