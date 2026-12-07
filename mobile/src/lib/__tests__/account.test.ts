import { confirmAndDeleteAccount, deleteAccount, signOut } from '../account';

const mockCallFunction = jest.fn();
jest.mock('../functions', () => ({ callFunction: (...a: unknown[]) => mockCallFunction(...a) }));

const mockUnregister = jest.fn(async () => undefined);
jest.mock('../push', () => ({ unregisterPush: () => mockUnregister() }));

const mockSignOut = jest.fn(async () => ({ error: null }));
jest.mock('../supabase', () => ({
  supabase: { auth: { signOut: () => mockSignOut() } },
}));

test('deleteAccount confirms with DELETE and signs out locally', async () => {
  mockCallFunction.mockResolvedValue({ deleted: true, deleted_drafts: 2, kept_applications: 1, anonymised_requests: 3, storage_cleanup_failed: 0 });
  expect(await deleteAccount()).toEqual({ deleted_drafts: 2, kept_applications: 1, anonymised_requests: 3 });
  expect(mockCallFunction).toHaveBeenCalledWith('account-delete', { body: { confirm: 'DELETE' } });
  expect(mockSignOut).toHaveBeenCalled();
});

test('deleteAccount does not sign out when the server refuses', async () => {
  mockSignOut.mockClear();
  mockCallFunction.mockRejectedValue(Object.assign(new Error('x'), { code: 'STAFF_ACCOUNT' }));
  await expect(deleteAccount()).rejects.toBeTruthy();
  expect(mockSignOut).not.toHaveBeenCalled();
});

test('signOut removes the device push token before ending the session', async () => {
  mockSignOut.mockClear();
  const order: string[] = [];
  mockUnregister.mockImplementationOnce(async () => { order.push('unregister'); });
  mockSignOut.mockImplementationOnce(async () => { order.push('signOut'); return { error: null }; });
  await signOut();
  expect(order).toEqual(['unregister', 'signOut']);
});

test('confirmAndDeleteAccount deletes only after the user confirms', async () => {
  mockCallFunction.mockReset().mockResolvedValue({ deleted: true, deleted_drafts: 0, kept_applications: 0, storage_cleanup_failed: 0 });
  const no = jest.fn(async () => false);
  expect(await confirmAndDeleteAccount(no)).toBeNull();
  expect(no).toHaveBeenCalled();
  expect(mockCallFunction).not.toHaveBeenCalled();
  expect(await confirmAndDeleteAccount(async () => true)).toEqual({ deleted_drafts: 0, kept_applications: 0, anonymised_requests: 0 });
  expect(mockCallFunction).toHaveBeenCalledWith('account-delete', { body: { confirm: 'DELETE' } });
});
