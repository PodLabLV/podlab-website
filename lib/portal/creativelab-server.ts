import type { SupabaseClient } from '@supabase/supabase-js';
import { CREATIVELAB_OFF, CREATIVELAB_PRODUCT, callUrlFromNote, type CreativeLabState } from './creativelab';

/** Is this client in CreativeLab, and where is their weekly call? A failed read means off, never an error page. */
export async function loadCreativeLab(db: SupabaseClient, clientId: string): Promise<CreativeLabState> {
  const { data, error } = await db
    .from('portal_client_products')
    .select('note')
    .eq('client_id', clientId)
    .eq('product', CREATIVELAB_PRODUCT)
    .order('created_at', { ascending: false })
    .limit(1);
  if (error || !data?.length) return CREATIVELAB_OFF;
  return { on: true, callUrl: callUrlFromNote((data[0] as { note: string | null }).note) };
}
