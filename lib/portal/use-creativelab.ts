'use client';

import { useEffect, useState } from 'react';
import { usePortal } from '@/lib/portal-data';
import { CREATIVELAB_OFF, type CreativeLabState } from './creativelab';

/** CreativeLab state for the signed-in client (or, for staff, ?client=). Off until loaded and on any failure. */
export function useCreativeLab(staffClient: string | null = null): CreativeLabState {
  const { accessToken } = usePortal();
  const [state, setState] = useState<CreativeLabState>(CREATIVELAB_OFF);
  useEffect(() => {
    if (!accessToken) return;
    const qs = staffClient ? `?clientId=${encodeURIComponent(staffClient)}` : '';
    fetch(`/api/portal/creativelab${qs}`, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: CreativeLabState | null) => j && setState(j))
      .catch(() => {});
  }, [accessToken, staffClient]);
  return state;
}
