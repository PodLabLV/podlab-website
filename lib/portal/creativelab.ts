/**
 * CreativeLab: Jodi-Kay Edwards' content program, run through PodLab. Pure
 * helpers; the reads are in creativelab-server.ts.
 *
 * A client is in CreativeLab when portal_client_products has a 'creativelab'
 * row. That row's note holds the weekly call link (the first https URL in it),
 * so switching a client on is one insert and needs no new columns.
 */

export const CREATIVELAB_PRODUCT = 'creativelab';
export const BLUEPRINT_SECTION_PREFIX = 'Blueprint · ';

export interface CreativeLabState {
  on: boolean;
  /** The recurring weekly call (Google Meet), when one is set. */
  callUrl: string | null;
}

export const CREATIVELAB_OFF: CreativeLabState = { on: false, callUrl: null };

/** First https link in the product note. Anything else (http, javascript:, text) is ignored. */
export function callUrlFromNote(note: string | null | undefined): string | null {
  if (!note) return null;
  const m = note.match(/https:\/\/[^\s<>"')]+/);
  if (!m) return null;
  try {
    const u = new URL(m[0]);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The Blueprint pre-fill file written by the creativelab-install skill (prefill_blueprint.py gather/write). */
export interface BlueprintAnswers {
  client: string;
  sections: Array<{
    title: string;
    note: string | null;
    items: Array<{ q: string; answer: string; source?: string }>;
  }>;
}

export interface IntakeSeedRow {
  section: string;
  prompt: string;
  help: string | null;
  kind: 'longtext';
  required: boolean;
  sort_order: number;
  /** Pre-filled answer; empty when we had nothing sourced. */
  answer: string;
}

/**
 * Blueprint questions as portal intake rows, in order, after any existing items.
 * "help me choose" answers are left blank so the client sees an open question,
 * with a note that Jodi-Kay will help with it.
 */
export function blueprintIntakeRows(b: BlueprintAnswers, startAt = 0): IntakeSeedRow[] {
  const out: IntakeSeedRow[] = [];
  let n = startAt;
  for (const s of b.sections ?? []) {
    const title = String(s.title ?? '').replace(/^\d+\.\s*/, '').trim();
    if (!title) continue;
    for (const it of s.items ?? []) {
      const prompt = String(it.q ?? '').trim();
      if (!prompt) continue;
      const raw = String(it.answer ?? '').trim();
      const helpMe = /^help me choose\.?$/i.test(raw);
      const help = helpMe
        ? 'You asked for help with this one. Leave it blank or write what you are leaning toward, and Jodi-Kay will go through it with you.'
        : raw
          ? 'We filled this in from what you have already told us. Check it and change anything that is off.'
          : s.note || null;
      out.push({
        section: `${BLUEPRINT_SECTION_PREFIX}${title}`,
        prompt: prompt.slice(0, 500),
        help,
        kind: 'longtext',
        required: false,
        sort_order: n++,
        answer: helpMe ? '' : raw.slice(0, 5000),
      });
    }
  }
  return out;
}
