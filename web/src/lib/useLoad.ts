import { useCallback, useEffect, useState } from 'react';

interface LoadState<T> { data: T | null; error: unknown; loading: boolean }

/** Runs `fn` when `deps` change or `reload()` is called; keeps the previous data while reloading. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): LoadState<T> & { reload: () => void } {
  const [state, setState] = useState<LoadState<T>>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => { if (active) setState({ data, error: null, loading: false }); },
      (error: unknown) => { if (active) setState((s) => ({ data: s.data, error, loading: false })); },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}
