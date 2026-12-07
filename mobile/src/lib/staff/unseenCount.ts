import { useEffect, useState } from 'react';
import { listAllRequests, type AdminRequest } from '../requests';

let count = 0;
const listeners = new Set<(n: number) => void>();

/** Publish the number of `unseen` requests to the tab badge. */
export function setUnseenFrom(list: readonly Pick<AdminRequest, 'status'>[]): void {
  count = list.filter((r) => r.status === 'unseen').length;
  listeners.forEach((l) => l(count));
}

/** Reload the list for the badge only. Failures (e.g. before MFA) leave the badge as it was. */
export async function refreshUnseenCount(): Promise<void> {
  try { setUnseenFrom(await listAllRequests()); } catch { /* badge is best-effort */ }
}

/** The badge number; loads once for admins. */
export function useUnseenCount(enabled: boolean): number {
  const [n, setN] = useState(count);
  useEffect(() => {
    if (!enabled) return;
    listeners.add(setN);
    refreshUnseenCount();
    return () => { listeners.delete(setN); };
  }, [enabled]);
  return enabled ? n : 0;
}
