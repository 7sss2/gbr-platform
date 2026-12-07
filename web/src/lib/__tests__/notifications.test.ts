import i18n from '../i18n';
import { notificationLink, notificationText } from '../notifications';

vi.mock('../supabase', () => ({ supabase: {} }));
beforeAll(() => i18n.changeLanguage('en'));

const n = (type: string, payload: Record<string, unknown>) => ({ id: '1', type, payload, created_at: '2026-10-08T10:00:00Z', read_at: null });

test('links open the case in the portal', () => {
  expect(notificationLink(n('case_assigned', { application_id: 'a1' }))).toBe('/case/a1');
  expect(notificationLink(n('case_assigned', {}))).toBeNull();
});

test('texts per type', () => {
  expect(notificationText(n('case_assigned', { application_number: 'APP-1' }))).toBe(i18n.t('notifications.case_assigned', { number: 'APP-1' }));
  expect(notificationText(n('committee_review', { application_number: 'APP-1' }))).toBe(i18n.t('notifications.committee_review', { number: 'APP-1' }));
  expect(notificationText(n('status_changed', { to: 'approved' }))).toBe(i18n.t('notifications.status_changed', { status: i18n.t('status.approved') }));
  expect(notificationText(n('message_received', {}))).toBe(i18n.t('notifications.message_received'));
  expect(notificationText(n('something_new', {}))).toBe(i18n.t('notifications.generic'));
});

test('refund notifications open the payment in the Control Center', () => {
  const r = n('refund_failed', { payment_id: 'p1', application_id: 'a1', application_number: 'APP-1' });
  expect(notificationLink(r)).toBe('/admin/payments?open=p1');
  expect(notificationText(r)).toBe(i18n.t('notifications.refund_failed', { number: 'APP-1' }));
  expect(notificationLink({ ...r, type: 'refund_after_decision' })).toBe('/admin/payments?open=p1');
});

test('a refund notification without a payment id falls back to the case', () => {
  expect(notificationLink(n('refund_failed', { application_id: 'a1' }))).toBe('/case/a1');
});
