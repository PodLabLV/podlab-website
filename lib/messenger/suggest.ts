/**
 * Messenger Lab: suggesting a group for each person, always with the reason.
 *
 * Two separate questions, on purpose:
 *   - group: how well the customer knows them (warm, cold, needs a look, do not contact)
 *   - fit:   how good a match they are for this goal (0–100)
 * A close friend can be a poor fit and a distant contact a perfect one. The
 * sorting queue ranks on both.
 *
 * Rules only. No AI in phase 1, so no contact data leaves our database.
 */

export type Group = 'warm' | 'cold' | 'review' | 'dnc';

export const GROUP_LABELS: Record<Group, string> = {
  warm: 'Warm',
  cold: 'Cold',
  review: 'Needs a look',
  dnc: 'Do not contact',
};

export interface PersonForRules {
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
  closeness: 'close' | 'know' | 'barely' | null;
  flags: string[];
  last_contact_at: string | null;
}

export interface Goal {
  goal_ask: string | null;
  ideal_person: string | null;
  area: string | null;
}

const WARM_FLAGS = ['family', 'friend', 'client', 'team'];
const BUSINESS_WORDS =
  /\b(llc|inc|corp|co|ltd|group|realty|properties|insurance|agency|services|solutions|studio|clinic|dental|law|church|team|office|front desk|reception|support|sales|info|admin|hq)\b/i;

/**
 * Why a first name would make a bad greeting ("Hey Reform", "Hey JD",
 * "Hey @jdoe"). Null when it looks like a person's name.
 */
export function greetingProblem(p: Pick<PersonForRules, 'first_name' | 'last_name' | 'display_name'>): string | null {
  const first = (p.first_name || '').trim();
  if (!first) return 'No first name to greet them by';
  if (/[@#]|\d/.test(first)) return `"${first}" looks like a handle, not a name`;
  if (/^[A-Z]\.?$|^([A-Z]\.){2,}$|^[A-Z]{2,3}$/.test(first)) return `"${first}" looks like initials`;
  if (first.length > 3 && first === first.toUpperCase() && /[A-Z]/.test(first)) return `"${first}" is all caps`;
  if (BUSINESS_WORDS.test(`${first} ${p.last_name || ''}`)) return `"${p.display_name}" looks like a business, not a person`;
  return null;
}

const daysSince = (date: string, now: Date) => (now.getTime() - Date.parse(`${date}T00:00:00Z`)) / 86_400_000;

export function suggestGroup(p: PersonForRules, suppressed: boolean, now = new Date()): { group: Group; reason: string } {
  if (suppressed || p.flags.includes('dnc')) {
    return { group: 'dnc', reason: suppressed ? 'On your do-not-contact list' : 'Marked do not contact' };
  }
  if (!p.phones.length && !p.emails.length && !p.profile_links.length) {
    return { group: 'review', reason: 'No phone, email or profile to reach them' };
  }
  const greeting = greetingProblem(p);
  if (greeting) return { group: 'review', reason: greeting };

  const flag = WARM_FLAGS.find((f) => p.flags.includes(f));
  if (flag) return { group: 'warm', reason: `You marked them as ${flag}` };
  if (p.closeness === 'close') return { group: 'warm', reason: 'You said you know them well' };
  if (p.closeness === 'know') return { group: 'warm', reason: 'You said you know them' };
  if (p.closeness === 'barely') return { group: 'cold', reason: 'You said you barely know them' };
  if (p.last_contact_at) {
    const d = daysSince(p.last_contact_at, now);
    if (d <= 365) return { group: 'warm', reason: `In touch within the last year (${p.last_contact_at})` };
    if (d <= 730) return { group: 'cold', reason: `Last in touch over a year ago (${p.last_contact_at})` };
    return { group: 'cold', reason: `Last in touch over two years ago (${p.last_contact_at})` };
  }
  return { group: 'cold', reason: 'In your contacts, with no sign of recent contact' };
}

/** Words worth matching: drops filler like "who", "own", "a". */
export function keywords(text: string | null): string[] {
  const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'for', 'to', 'who', 'with', 'that', 'at', 'on', 'people', 'person', 'someone', 'anyone', 'my', 'our', 'their', 'own', 'owns', 'is', 'are', 'like', 'local']);
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .map((w) => w.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})s$/, ''));
}

/** Area codes as a location hint only, never proof. Las Vegas first; extend as customers need. */
const AREA_HINTS: Record<string, string> = {
  '702': 'las vegas nv nevada henderson',
  '725': 'las vegas nv nevada henderson',
  '775': 'reno nv nevada',
};

function textHas(hay: string, words: string[]): string[] {
  const h = ` ${keywords(hay).join(' ')} `;
  return words.filter((w) => h.includes(` ${w} `));
}

export function fitScore(p: PersonForRules, group: Group, goal: Goal): { score: number; reason: string } {
  if (group === 'dnc') return { score: 0, reason: 'Do not contact' };
  const parts: string[] = [];
  let score = 0;

  if (p.phones.length) score += 15;
  if (p.emails.length) score += 10;
  if (group === 'warm') {
    score += 20;
    parts.push('knows you');
  }

  const ideal = keywords(goal.ideal_person);
  if (ideal.length) {
    const hit = textHas(`${p.title || ''} ${p.company || ''}`, ideal);
    if (hit.length) {
      score += 35;
      parts.push(`matches "${hit.join(', ')}"`);
    }
  }

  const area = keywords(goal.area);
  if (area.length) {
    const hit = textHas(`${p.city || ''} ${p.region || ''}`, area);
    if (hit.length) {
      score += 20;
      parts.push(`in ${[p.city, p.region].filter(Boolean).join(', ')}`);
    } else {
      const code = p.phones.find((ph) => ph.startsWith('+1'))?.slice(2, 5);
      if (code && AREA_HINTS[code] && textHas(AREA_HINTS[code], area).length) {
        score += 10;
        parts.push(`${code} area code (a hint, not proof)`);
      }
    }
  }

  if (group === 'review') score = Math.min(score, 30);
  const reason = !ideal.length && !area.length
    ? 'Set your goal to rank people by fit'
    : parts.length
      ? parts.join(' · ')
      : 'Nothing yet ties them to your goal';
  return { score: Math.max(0, Math.min(100, score)), reason };
}
