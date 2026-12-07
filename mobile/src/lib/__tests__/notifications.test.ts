jest.mock('../supabase', () => ({ supabase: {} }));
import i18n, { formatDate } from '../i18n';
import { notificationTarget, notificationText } from '../notifications';

beforeAll(() => i18n.changeLanguage('en'));
const n = (type: string, payload: Record<string, unknown>) => ({ id: '1', type, payload, created_at: '2026-10-05T10:00:00Z', read_at: null });

test('unknown types fall back to a generic text', () => {
  expect(notificationText(n('something_new', {}))).toBe(i18n.t('notifications.generic'));
});

test('record corrected or cancelled', () => {
  expect(notificationText(n('record_updated', { certificate_number: 'GBR-C-2' })))
    .toBe(i18n.t('notifications.record_updated', { number: 'GBR-C-2' }));
  expect(notificationText(n('record_cancelled', { record_id: 'GBR-WR-1' })))
    .toBe(i18n.t('notifications.record_cancelled', { id: 'GBR-WR-1' }));
});

test('retired wizard notifications fall back to generic text and open nothing', () => {
  expect(notificationText(n('payment_received', { amount: 15000 }))).toBe(i18n.t('notifications.generic'));
  expect(notificationTarget(n('message_received', { application_id: 'a1' }))).toBeNull();
  expect(notificationTarget(n('case_assigned', { application_id: 'a1' }), adminKind)).toBeNull();
});

const adminKind = { isAdmin: true } as const;

test('request notifications: applicant goes to the cabinet, admin to the request', () => {
  expect(notificationTarget(n('request_received', { request_id: 'r1' }))).toEqual({ pathname: '/(tabs)/cabinet' });
  expect(notificationTarget(n('request_status_changed', { request_id: 'r1', from: 'unseen', to: 'accepted' }))).toEqual({ pathname: '/(tabs)/cabinet' });
  expect(notificationTarget(n('request_new', { request_id: 'r1' }), adminKind)).toEqual({ pathname: '/staff/request/[id]', params: { id: 'r1' } });
  expect(notificationTarget(n('request_new', { request_id: 'r1' }), null)).toBeNull();
});

test('request notification texts', () => {
  expect(notificationText(n('request_received', { request_id: 'r1' }))).toBe(i18n.t('notifications.request_received'));
  expect(notificationText(n('request_new', { request_id: 'r1' }))).toBe(i18n.t('notifications.request_new'));
  expect(notificationText(n('request_status_changed', { request_id: 'r1', to: 'accepted' })))
    .toBe('Request status: Accepted — we will contact you');
});
