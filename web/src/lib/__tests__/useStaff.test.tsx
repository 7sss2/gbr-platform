import { act, renderHook, waitFor } from '@testing-library/react';
import { useStaff } from '../staff';

const h = vi.hoisted(() => ({ fail: false, failWith: null as unknown, signOut: vi.fn(() => Promise.resolve({ error: null })) }));

vi.mock('../supabase', () => {
  const rows = () => {
    if (h.failWith) return Promise.resolve({ data: null, error: h.failWith });
    return h.fail ? Promise.resolve({ data: null, error: new Error('net') }) : Promise.resolve({ data: [{ role: 'super_admin' }], error: null });
  };
  return {
    supabase: {
      from: () => ({ select: () => ({ eq: rows }) }),
      auth: {
        signOut: h.signOut,
        mfa: {
          getAuthenticatorAssuranceLevel: () => Promise.resolve({ data: { currentLevel: 'aal2' }, error: null }),
          listFactors: () => Promise.resolve({ data: { all: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] }, error: null }),
        },
      },
    },
  };
});

test('a failed refresh keeps the last good state; a first-load failure is fatal', async () => {
  h.fail = false;
  const { result } = renderHook(() => useStaff('u1'));
  await waitFor(() => expect(result.current.kind?.isAdmin).toBe(true));
  expect(result.current.mfa?.step).toBe('ready');

  h.fail = true;
  act(() => { window.dispatchEvent(new Event('focus')); });
  await new Promise((r) => setTimeout(r, 20));
  expect(result.current.error).toBeNull();
  expect(result.current.kind?.isAdmin).toBe(true);
  expect(result.current.mfa?.step).toBe('ready');

  const fresh = renderHook(() => useStaff('u2'));
  await waitFor(() => expect(fresh.result.current.error).toBeTruthy());
  expect(h.signOut).not.toHaveBeenCalled();
});

test('a session whose user is gone signs out locally instead of offering a retry', async () => {
  h.fail = false;
  h.failWith = Object.assign(new Error('User from sub claim in JWT does not exist'), { code: 'user_not_found', status: 403 });
  renderHook(() => useStaff('u3'));
  await waitFor(() => expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' }));
  h.failWith = null;
});
