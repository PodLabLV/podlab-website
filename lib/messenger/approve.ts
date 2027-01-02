/**
 * Messenger Lab: one-tap approve. Turns "accept the suggestion for everyone
 * still ticked" into the bulk sort calls the people route takes (one group
 * per call, at most 100 ids each). Pure.
 */

import type { Group } from './suggest';

export const MAX_SORT_IDS = 100;

export function approvalBatches(people: ReadonlyArray<{ id: string; suggested_group: Group }>, unticked: ReadonlySet<string> = new Set()): Array<{ group: Group; ids: string[] }> {
  const byGroup = new Map<Group, string[]>();
  for (const p of people) {
    if (unticked.has(p.id)) continue;
    byGroup.set(p.suggested_group, [...(byGroup.get(p.suggested_group) ?? []), p.id]);
  }
  const out: Array<{ group: Group; ids: string[] }> = [];
  for (const [group, ids] of byGroup) for (let i = 0; i < ids.length; i += MAX_SORT_IDS) out.push({ group, ids: ids.slice(i, i + MAX_SORT_IDS) });
  return out;
}

/**
 * The one line shown under a name: why they fit the goal when something ties
 * them to it, otherwise why they got their group.
 */
export function shortReason(p: { fit_reason: string; suggested_reason: string }): string {
  const generic = /^(Set your goal|Nothing yet ties|Do not contact)/.test(p.fit_reason);
  const r = !generic && p.fit_reason ? p.fit_reason : p.suggested_reason;
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : '';
}
