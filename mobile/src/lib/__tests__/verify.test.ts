import { FunctionError } from '../functions';
import { verifyRecords, verifyState } from '../verify';

const mockCall = jest.fn();
jest.mock('../functions', () => {
  const actual = jest.requireActual('../functions');
  return { ...actual, callFunction: (...a: unknown[]) => mockCall(...a) };
});

test('returns results from the verify function without auth', async () => {
  mockCall.mockResolvedValue({ results: [{ record_id: 'GBR-WR-2026-KZ-000001' }] });
  const out = await verifyRecords('  gbr-wr-2026-kz-000001 ');
  expect(out.map((r) => r.record_id)).toEqual(['GBR-WR-2026-KZ-000001']);
  expect(mockCall).toHaveBeenCalledWith('verify', { method: 'GET', query: { q: 'gbr-wr-2026-kz-000001' }, auth: false });
});

test('RECORD_NOT_FOUND means no results', async () => {
  mockCall.mockRejectedValue(new FunctionError(404, 'RECORD_NOT_FOUND', 'x'));
  expect(await verifyRecords('nothing')).toEqual([]);
});

test('other errors are thrown', async () => {
  mockCall.mockRejectedValue(new FunctionError(429, 'RATE_LIMITED', 'x'));
  await expect(verifyRecords('a')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
});

import i18n, { formatDate } from '../i18n';
import { recordStatusLabel, revokedNotice, type VerifyResult } from '../verify';

const result = (over: Partial<VerifyResult> = {}): VerifyResult => ({
  record_id: 'GBR-WR-2026-KZ-000001', title: { en: 'x' }, holder_name: 'A', country_code: 'KZ', category_slug: null, category_name: null,
  record_date: null, location: null, result: null, status: 'updated', status_changed_at: '2026-10-02T10:00:00Z', cancelled_at: null,
  registered_at: '2026-10-01T10:00:00Z', certificate_number: 'GBR-C-2026-0000002', matched_certificate: null, matched_revoked: false, ...over,
});

test('an old certificate number says it is revoked and names the current one', () => {
  void i18n.changeLanguage('en');
  expect(revokedNotice(result())).toBeNull();
  expect(revokedNotice(result({ matched_certificate: 'GBR-C-2026-0000001', matched_revoked: true })))
    .toBe(i18n.t('verify.revoked', { matched: 'GBR-C-2026-0000001', current: 'GBR-C-2026-0000002' }));
  expect(revokedNotice(result({ status: 'cancelled', certificate_number: null, matched_certificate: 'GBR-C-2026-0000001', matched_revoked: true })))
    .toBe(i18n.t('verify.revokedCancelled', { matched: 'GBR-C-2026-0000001' }));
});

test('record status labels', () => {
  void i18n.changeLanguage('en');
  const at = '2026-10-02T10:00:00Z';
  expect(recordStatusLabel('verified', at)).toBe(i18n.t('record.statusActive'));
  expect(recordStatusLabel('active', at)).toBe(i18n.t('record.statusActive'));
  expect(recordStatusLabel('updated', at)).toBe(i18n.t('record.statusUpdated', { date: formatDate(at) }));
  expect(recordStatusLabel('cancelled', at)).toBe(i18n.t('verify.cancelled', { date: formatDate(at) }));
});

test('a record status label is built in the language it is given', () => {
  void i18n.changeLanguage('en');
  const at = '2026-10-02T10:00:00Z';
  expect(recordStatusLabel('active', at, 'ru')).toBe(i18n.getFixedT('ru')('record.statusActive'));
  expect(recordStatusLabel('updated', at, 'ru')).toContain('2 октября 2026');
});

test('a revoked old certificate number is not shown as a valid find', () => {
  expect(verifyState(result())).toBe('valid');
  expect(verifyState(result({ matched_certificate: 'GBR-C-2026-0000001', matched_revoked: true }))).toBe('revoked');
  expect(verifyState(result({ status: 'cancelled', cancelled_at: '2026-10-03T10:00:00Z' }))).toBe('cancelled');
});
