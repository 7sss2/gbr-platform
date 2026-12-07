import { safeNext } from '../session';
import { gateState, qrImageSrc } from '../staff';

const base = { sessionLoading: false, hasSession: true, staffLoading: false, error: null, kind: { isAdmin: true } as const, mfa: { step: 'ready' as const, factorId: 'f1' } };

test('gateState walks session → roles → MFA', () => {
  expect(gateState({ ...base, sessionLoading: true })).toBe('loading');
  expect(gateState({ ...base, hasSession: false })).toBe('login');
  expect(gateState({ ...base, staffLoading: true })).toBe('loading');
  expect(gateState({ ...base, error: new Error('x') })).toBe('error');
  expect(gateState({ ...base, kind: null })).toBe('no-access');
  expect(gateState({ ...base, mfa: { step: 'verify', factorId: 'f1' } })).toBe('mfa');
  expect(gateState({ ...base, mfa: null })).toBe('mfa');
  expect(gateState(base)).toBe('ready');
});

test('qrImageSrc turns the Auth QR into a valid data URL', () => {
  const raw = 'data:image/svg+xml;utf-8,<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
  expect(qrImageSrc(raw)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>')}`);
  const encoded = `data:image/svg+xml;utf-8,${encodeURIComponent('<svg/>')}`;
  expect(qrImageSrc(encoded)).toBe(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg/>')}`);
});

test('safeNext only allows paths inside the portal', () => {
  expect(safeNext('/case/abc?x=1')).toBe('/case/abc?x=1');
  expect(safeNext('//evil.example')).toBe('/requests');
  expect(safeNext('https://evil.example')).toBe('/requests');
  expect(safeNext(null)).toBe('/requests');
  expect(safeNext('/\\evil.example')).toBe('/requests');
  expect(safeNext('/\t/evil.example')).toBe('/requests');
  expect(safeNext('/\n/evil.example')).toBe('/requests');
  expect(safeNext('/login?next=/requests')).toBe('/requests');
});
