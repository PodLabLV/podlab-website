import { NextResponse } from 'next/server';
import { admin, resolveCaller, viewAsId } from '@/lib/portal-server';
import { buildOverview } from '@/lib/tiptop/overview';
import { beakerEmails, isBeaker } from '@/lib/portal/beaker';
import { loadCreativeLab } from '@/lib/portal/creativelab-server';
import { CREATIVELAB_OFF, type CreativeLabState } from '@/lib/portal/creativelab';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface NavPayload {
  /** Things waiting on the client, per page. Zero means no badge. */
  badges: Partial<Record<'intake' | 'scripts' | 'deliverables' | 'actions' | 'brand' | 'production', number>>;
  /** Pages that are finished on the client's side: a check instead of a badge. */
  done: Partial<Record<'intake' | 'brand', boolean>>;
  /** Pages with something in them. Hidden pages are still reachable by URL. */
  show: Record<'growth' | 'document' | 'intake' | 'delivery' | 'production' | 'deliverables' | 'scripts' | 'actions' | 'content' | 'reports' | 'invoices' | 'referrals' | 'messenger', boolean>;
  /** CreativeLab clients get the content plan, reports and their weekly call. */
  creativelab: CreativeLabState;
}

/** GET — the sidebar: what to show, what's waiting, and the build level. The client's own data only. */
export async function GET(req: Request) {
  const db = admin();
  const caller = await resolveCaller(req, db);
  if (!caller) return NextResponse.json({ error: 'Not authorized' }, { status: 401 });

  // Only what the menu shows. The Game Plan, Content Plan, Growth Chain, phases,
  // reports and the level card are off the menu, so their reads are skipped.
  const [o, beaker, creativelab, messenger] = await Promise.all([
    buildOverview(db, caller, { skip: ['profile', 'chain', 'phases', 'potatoes', 'plans', 'content'] }),
    beakerEmails(db, caller, Boolean(viewAsId(req)))
      .then((emails) => isBeaker(db, emails))
      .catch(() => null),
    loadCreativeLab(db, caller.clientId).catch(() => CREATIVELAB_OFF),
    // Messenger Lab shows only once PodLab switches it on for this client.
    db
      .from('messenger_settings')
      .select('enabled')
      .eq('client_id', caller.clientId)
      .maybeSingle()
      .then((r) => Boolean(r.data?.enabled), () => false),
  ]);

  const waitingScripts = o.scripts.items.filter((s) => s.waitingOnYou).length;
  const waitingDeliverables = o.deliverables.items.filter((d) => d.waitingOnYou).length;
  const cutsToWatch = o.production.videos.filter((v) => v.hasVideo && !v.done && !v.lastNoteByYou).length;

  const payload: NavPayload = {
    badges: {
      intake: o.intake.total && !o.intake.submitted ? Math.max(1, o.intake.requiredLeft) : 0,
      scripts: waitingScripts,
      deliverables: waitingDeliverables,
      actions: o.actionItems.open.length,
      brand: o.brand.available ? o.brand.gaps.length : 0,
      production: cutsToWatch,
    },
    done: {
      intake: o.intake.total > 0 && o.intake.submitted,
      brand: o.brand.available && o.brand.gaps.length === 0,
    },
    show: {
      growth: false,
      document: o.document.has,
      intake: o.intake.total > 0,
      delivery: false,
      production: o.production.videos.length > 0,
      deliverables: o.deliverables.items.length > 0,
      scripts: o.scripts.items.length > 0,
      actions: o.actionItems.open.length + o.actionItems.done > 0,
      content: creativelab.on,
      reports: creativelab.on,
      invoices: o.invoices.open.length + o.invoices.paidCount > 0,
      referrals: Boolean(beaker),
      messenger,
    },
    creativelab,
  };
  return NextResponse.json(payload, { headers: { 'Cache-Control': 'no-store' } });
}
