import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveCaller, viewAsId, type PortalCaller } from '@/lib/portal-server';
import { reportError } from '@/lib/alerts';

/**
 * Who may open a customer's Messenger Lab list.
 *
 *  - The customer (or a teammate on their account): always, once PodLab has
 *    switched Messenger Lab on for them.
 *  - PodLab staff previewing as the customer: only when the customer has turned
 *    on staff access, read-only (resolveCaller already refuses writes in
 *    view-as), and every read is written to messenger_audit.
 *
 * client_id always comes from the token, never from the request body.
 */

export interface MessengerSettings {
  client_id: string;
  enabled: boolean;
  goal_ask: string | null;
  ideal_person: string | null;
  area: string | null;
  staff_access: boolean;
  staff_access_at: string | null;
}

export interface MessengerCaller {
  caller: PortalCaller;
  clientId: string;
  actor: string;
  settings: MessengerSettings;
  /** Staff previewing (read-only). */
  preview: boolean;
}

export async function loadSettings(db: SupabaseClient, clientId: string): Promise<MessengerSettings | null> {
  const { data, error } = await db
    .from('messenger_settings')
    .select('client_id, enabled, goal_ask, ideal_person, area, staff_access, staff_access_at')
    .eq('client_id', clientId)
    .maybeSingle();
  if (error) {
    reportError('[messenger] settings read failed', error.message);
    return null;
  }
  return (data as MessengerSettings | null) ?? null;
}

export async function audit(db: SupabaseClient, clientId: string, actor: string, action: string, detail: Record<string, unknown> = {}): Promise<void> {
  const { error } = await db.from('messenger_audit').insert({ client_id: clientId, actor, action, detail });
  if (error) reportError('[messenger] audit insert failed', error.message);
}

const deny = (status: number, error: string) => ({ error: NextResponse.json({ error }, { status }) });

export async function resolveMessenger(req: Request, db: SupabaseClient): Promise<MessengerCaller | { error: NextResponse }> {
  const caller = await resolveCaller(req, db);
  if (!caller) return deny(401, 'Not authorized');
  const settings = await loadSettings(db, caller.clientId);
  if (!settings?.enabled) return deny(403, "Messenger Lab isn't switched on for this account yet.");

  const preview = Boolean(viewAsId(req));
  if (preview) {
    if (!settings.staff_access) return deny(403, "This client hasn't turned on staff access to their contact list.");
    await audit(db, caller.clientId, 'PodLab staff (view as)', 'staff_view', { path: new URL(req.url).pathname });
  }
  return { caller, clientId: caller.clientId, actor: caller.displayName, settings, preview };
}

export const noStore = { 'Cache-Control': 'no-store' };
