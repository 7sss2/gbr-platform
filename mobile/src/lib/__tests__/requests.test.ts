const mockRpc = jest.fn();
const mockFrom = jest.fn();
jest.mock('../supabase', () => ({
  supabase: { rpc: (...a: unknown[]) => mockRpc(...a), from: (...a: unknown[]) => mockFrom(...a) },
}));
import { errorMessage } from '../errors';
import i18n from '../i18n';
import { listAllRequests, listMyRequests, openRequest, REQUEST_ERROR_OVERRIDES, setRequestStatus, submitRequest } from '../requests';

const form = {
  firstName: '  Акижан ', lastName: ' Ахметов ', age: ' 35 ', phone: ' +7 701 123-45-67 ', email: ' a@example.com ',
  description: `  ${'x'.repeat(25)}  `,
  guardianName: ' Someone ', guardianPhone: '+7 701 000 00 00', guardianConsent: true,
};

function chain(result: { data: unknown; error: unknown }) {
  const c: Record<string, jest.Mock> & { then?: unknown } = {};
  for (const m of ['select', 'order', 'eq']) c[m] = jest.fn(() => c);
  c.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return c;
}

beforeEach(() => { mockRpc.mockReset(); mockFrom.mockReset(); });

test('submitRequest sends trimmed values and age as a number', async () => {
  mockRpc.mockResolvedValue({ data: { id: 'r1', status: 'unseen' }, error: null });
  expect(await submitRequest(form)).toEqual({ id: 'r1' });
  expect(mockRpc).toHaveBeenCalledWith('submit_record_request', {
    p_first_name: 'Акижан', p_last_name: 'Ахметов', p_age: 35, p_phone: '+7 701 123-45-67', p_email: 'a@example.com',
    p_description: 'x'.repeat(25), p_guardian_name: undefined, p_guardian_phone: undefined, p_guardian_consent: false,
  });
});

test('submitRequest sends the trimmed guardian of a minor', async () => {
  mockRpc.mockResolvedValue({ data: { id: 'r2', status: 'unseen' }, error: null });
  await submitRequest({ ...form, age: '15', guardianName: ' Дана Ахметова ', guardianPhone: ' +7 701 111 11 11 ' });
  expect(mockRpc).toHaveBeenCalledWith('submit_record_request', expect.objectContaining({
    p_age: 15, p_guardian_name: 'Дана Ахметова', p_guardian_phone: '+7 701 111 11 11', p_guardian_consent: true,
  }));
});

test('RPC errors surface with their code and translate', async () => {
  await i18n.changeLanguage('en');
  mockRpc.mockResolvedValue({ data: null, error: { message: 'RATE_LIMITED', code: 'P0001' } });
  const e = await submitRequest(form).catch((x) => x);
  expect(errorMessage(e, REQUEST_ERROR_OVERRIDES)).toBe('Too many requests in one day. Please try again tomorrow.');
  mockRpc.mockResolvedValue({ data: null, error: { message: 'INVALID_AGE', code: '22023' } });
  const e2 = await submitRequest(form).catch((x) => x);
  expect(errorMessage(e2, REQUEST_ERROR_OVERRIDES)).not.toMatch(/INVALID_AGE/);
  expect(i18n.exists('errors.INVALID_AGE')).toBe(true);
});

test('listMyRequests selects own rows without staff-only columns, newest first', async () => {
  const c = chain({ data: [{ id: 'r1' }], error: null });
  mockFrom.mockReturnValue(c);
  expect(await listMyRequests()).toEqual([{ id: 'r1' }]);
  expect(mockFrom).toHaveBeenCalledWith('record_requests');
  expect(c.select.mock.calls[0][0]).not.toMatch(/staff_note|inbox_emailed_at/);
  expect(c.order).toHaveBeenCalledWith('created_at', { ascending: false });
});

test('listAllRequests uses the admin-only RPC and filters by status when given', async () => {
  const c = chain({ data: [], error: null });
  mockRpc.mockReturnValue(c);
  await listAllRequests('unseen');
  expect(mockRpc).toHaveBeenCalledWith('list_record_requests');
  expect(mockFrom).not.toHaveBeenCalled();
  expect(c.eq).toHaveBeenCalledWith('status', 'unseen');
  const c2 = chain({ data: [], error: null });
  mockRpc.mockReturnValue(c2);
  await listAllRequests();
  expect(c2.eq).not.toHaveBeenCalled();
});

test('openRequest and setRequestStatus call the RPCs', async () => {
  mockRpc.mockResolvedValue({ data: { id: 'r1' }, error: null });
  expect(await openRequest('r1')).toEqual({ id: 'r1' });
  expect(mockRpc).toHaveBeenCalledWith('open_record_request', { p_id: 'r1' });
  await setRequestStatus('r1', 'accepted', 'call them');
  expect(mockRpc).toHaveBeenLastCalledWith('set_record_request_status', { p_id: 'r1', p_status: 'accepted', p_note: 'call them' });
  await setRequestStatus('r1', 'rejected');
  expect(mockRpc).toHaveBeenLastCalledWith('set_record_request_status', { p_id: 'r1', p_status: 'rejected' });
});

test('listing errors are thrown', async () => {
  mockFrom.mockReturnValue(chain({ data: null, error: { message: 'x', code: '42501' } }));
  await expect(listMyRequests()).rejects.toMatchObject({ code: '42501' });
});
