'use client';

import { useParams } from 'next/navigation';
import ScriptReview from '@/components/portal/ScriptReview';

/** One script on its own page. The same review is stacked per shoot at /portal/scripts/pack/[key]. */
export default function ScriptReviewPage() {
  const params = useParams();
  return <ScriptReview scriptId={String(params?.id ?? '')} />;
}
