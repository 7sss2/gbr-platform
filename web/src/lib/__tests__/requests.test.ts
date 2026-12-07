const mockRpc = vi.fn();
vi.mock('../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
import { listAllRequests, requestPath, setRequestStatus, sortRequests, type AdminRequest } from '../requests';

const r = (id: string, status: AdminRequest['status'], created_at: string) => ({ id, status, created_at }) as AdminRequest;

test('unseen requests come first, then newest first', () => {
  const sorted = sortRequests([
    r('old-seen', 'accepted', '2026-10-01T10:00:00Z'),
    r('new-seen', 'in_review', '2026-10-05T10:00:00Z'),
    r('old-unseen', 'unseen', '2026-10-02T10:00:00Z'),
    r('new-unseen', 'unseen', '2026-10-04T10:00:00Z'),
  ]);
  expect(sorted.map((x) => x.id)).toEqual(['new-unseen', 'old-unseen', 'new-seen', 'old-seen']);
});

test('the request link matches the one in the staff inbox e-mail', () => {
  expect(requestPath('abc-1')).toBe('/requests/abc-1');
});

test('the admin list comes from the admin-only RPC, not a table select', async () => {
  mockRpc.mockReset().mockResolvedValue({ data: [{ id: 'r1' }], error: null });
  expect(await listAllRequests()).toEqual([{ id: 'r1' }]);
  expect(mockRpc).toHaveBeenCalledWith('list_record_requests');
});

test('setRequestStatus omits the note unless one is given', async () => {
  mockRpc.mockReset().mockResolvedValue({ data: { id: 'r1' }, error: null });
  await setRequestStatus('r1', 'accepted');
  expect(mockRpc).toHaveBeenLastCalledWith('set_record_request_status', { p_id: 'r1', p_status: 'accepted' });
  await setRequestStatus('r1', 'accepted', '');
  expect(mockRpc).toHaveBeenLastCalledWith('set_record_request_status', { p_id: 'r1', p_status: 'accepted', p_note: '' });
});
