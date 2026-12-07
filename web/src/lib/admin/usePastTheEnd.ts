import { useEffect } from 'react';

/**
 * A hand-edited or stale page number past the end returns no rows (and total_count 0), which would leave
 * an empty page without pagination: go back to page 1. `loadedKey` is the query the shown result belongs to;
 * useLoad keeps the previous result while loading, and that one must not trigger the redirect.
 */
export function usePastTheEnd(p: { loadedKey: string | null; key: string; empty: boolean; page: number; toFirstPage: () => void }): void {
  const past = p.loadedKey === p.key && p.empty && p.page > 1;
  useEffect(() => {
    if (past) p.toFirstPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [past]);
}
