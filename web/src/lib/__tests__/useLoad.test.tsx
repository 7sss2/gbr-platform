import { act, renderHook, waitFor } from '@testing-library/react';
import { useLoad } from '../useLoad';

test('loads, exposes errors and reloads', async () => {
  let n = 0;
  const fn = vi.fn(async () => {
    n += 1;
    if (n === 1) throw new Error('boom');
    return n;
  });
  const { result } = renderHook(() => useLoad(fn, []));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect((result.current.error as Error).message).toBe('boom');
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.data).toBe(2));
  expect(result.current.error).toBeNull();
});
