/**
 * Switch a client on for CreativeLab in the portal and load their pre-filled
 * Blueprint into Intake. Dry run unless --write.
 *
 *   node --experimental-strip-types --no-warnings --import ./scripts/alias.mjs \
 *     scripts/creativelab-blueprint.ts --email owner@client.com \
 *     --answers "<client folder>/CreativeLab Blueprint/blueprint-answers.json" \
 *     [--call-url https://meet.google.com/xxx-xxxx-xxx] [--write]
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from
 * .env.local when present). Safe to re-run: it never duplicates the product row
 * or the Blueprint questions, and never overwrites an answer the client typed.
 */
import { readFileSync, existsSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { BLUEPRINT_SECTION_PREFIX, CREATIVELAB_PRODUCT, blueprintIntakeRows, callUrlFromNote, type BlueprintAnswers } from '@/lib/portal/creativelab';

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
}
const WRITE = process.argv.includes('--write');

if (existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

async function main() {
  const email = arg('email')?.toLowerCase().trim();
  const answersPath = arg('answers');
  const callUrl = arg('call-url');
  if (!email || !answersPath) throw new Error('Usage: --email <client email> --answers <blueprint-answers.json> [--call-url https://...] [--write]');
  if (callUrl && !callUrlFromNote(callUrl)) throw new Error('--call-url must be an https link');

  const answers = JSON.parse(readFileSync(answersPath, 'utf8')) as BlueprintAnswers;
  if (!Array.isArray(answers.sections)) throw new Error('That file has no sections: is it blueprint-answers.json?');

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: client, error: cErr } = await db.from('portal_clients').select('id, business_name').ilike('email', email).maybeSingle();
  if (cErr) throw new Error(`Client lookup failed: ${cErr.message}`);
  if (!client) throw new Error(`No portal client with email ${email}. Invite them to the portal first.`);
  console.log(`Client: ${client.business_name} (${client.id})${WRITE ? '' : '  [dry run]'}`);

  // 1. Product row: switches on Content Plan + Reports and holds the call link.
  const { data: prod } = await db.from('portal_client_products').select('id, note').eq('client_id', client.id).eq('product', CREATIVELAB_PRODUCT).maybeSingle();
  if (!prod) {
    console.log(`+ CreativeLab product row${callUrl ? ` (weekly call ${callUrl})` : ' (no weekly call link yet)'}`);
    if (WRITE) {
      const { error } = await db.from('portal_client_products').insert({ client_id: client.id, product: CREATIVELAB_PRODUCT, source: 'creativelab-install', note: callUrl ? `Weekly call: ${callUrl}` : null });
      if (error) throw new Error(`Product insert failed: ${error.message}`);
    }
  } else if (callUrl && callUrlFromNote(prod.note) !== new URL(callUrl).toString()) {
    console.log(`~ weekly call link -> ${callUrl}`);
    if (WRITE) {
      const { error } = await db.from('portal_client_products').update({ note: `Weekly call: ${callUrl}` }).eq('id', prod.id);
      if (error) throw new Error(`Product update failed: ${error.message}`);
    }
  } else {
    console.log('= CreativeLab already on');
  }

  // 2. Blueprint questions, after whatever Intake already has.
  const { data: existing, error: iErr } = await db.from('portal_intake_items').select('id, section, sort_order').eq('client_id', client.id);
  if (iErr) throw new Error(`Intake read failed: ${iErr.message}`);
  if ((existing ?? []).some((r) => String(r.section).startsWith(BLUEPRINT_SECTION_PREFIX))) {
    console.log('= Blueprint already in Intake; left as is (the client may have started answering)');
    return;
  }
  const start = Math.max(0, ...(existing ?? []).map((r) => Number(r.sort_order) + 1));
  const rows = blueprintIntakeRows(answers, start);
  const filled = rows.filter((r) => r.answer).length;
  console.log(`+ ${rows.length} Blueprint questions (${filled} pre-filled, ${rows.length - filled} open)`);
  for (const r of rows) console.log(`    ${r.answer ? '[filled]' : '[open]  '} ${r.section.slice(BLUEPRINT_SECTION_PREFIX.length)} / ${r.prompt}`);
  if (!WRITE) {
    console.log('\nDry run. Add --write to apply.');
    return;
  }
  const { data: inserted, error: insErr } = await db
    .from('portal_intake_items')
    .insert(rows.map(({ answer: _a, ...r }) => ({ ...r, client_id: client.id })))
    .select('id, sort_order');
  if (insErr || !inserted) throw new Error(`Intake insert failed: ${insErr?.message}`);
  const bySort = new Map(inserted.map((r) => [Number(r.sort_order), r.id as string]));
  const answerRows = rows.filter((r) => r.answer).map((r) => ({ client_id: client.id, item_id: bySort.get(r.sort_order)!, value: r.answer }));
  if (answerRows.length) {
    const { error } = await db.from('portal_intake_answers').insert(answerRows);
    if (error) throw new Error(`Answers insert failed: ${error.message}`);
  }
  console.log(`Done: ${inserted.length} questions, ${answerRows.length} answers.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
