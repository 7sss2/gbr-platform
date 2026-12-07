import { mfaError, mfaStep, qrSvg, startEnroll, verifyCode } from '../mfa';

const mockMfa = {
  listFactors: jest.fn(),
  unenroll: jest.fn(async () => ({ data: {}, error: null })),
  enroll: jest.fn(),
  challengeAndVerify: jest.fn(),
};
// getter: the factory runs before `mockMfa` is initialised, so read it lazily
jest.mock('../../supabase', () => ({ supabase: { auth: { get mfa() { return mockMfa; } } } }));

const totp = (id: string, status: string) => ({ id, factor_type: 'totp', status });

test('mfaStep: aal2 is ready, a verified factor asks for a code, otherwise enrol', () => {
  expect(mfaStep('aal2', [totp('f1', 'verified')])).toEqual({ step: 'ready', factorId: 'f1' });
  expect(mfaStep('aal1', [totp('f0', 'unverified'), totp('f1', 'verified')])).toEqual({ step: 'verify', factorId: 'f1' });
  expect(mfaStep('aal1', [totp('f0', 'unverified')])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep(null, [])).toEqual({ step: 'enroll', factorId: null });
});

test('qrSvg strips the data-URL prefix and decodes encoded SVG', () => {
  expect(qrSvg('data:image/svg+xml;utf-8,<svg a="1"/>')).toBe('<svg a="1"/>');
  expect(qrSvg('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E')).toBe('<svg/>');
});

test('startEnroll removes abandoned unverified factors first', async () => {
  mockMfa.listFactors.mockResolvedValue({ data: { all: [totp('old', 'unverified'), totp('keep', 'verified')] }, error: null });
  mockMfa.enroll.mockResolvedValue({ data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABC' } }, error: null });
  expect(await startEnroll(42)).toEqual({ factorId: 'new', qr: '<svg/>', secret: 'ABC' });
  expect(mockMfa.unenroll).toHaveBeenCalledTimes(1);
  expect(mockMfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
  expect(mockMfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'GBR 42' });
});

test('verifyCode rejects malformed codes locally and maps server errors', async () => {
  await expect(verifyCode('f1', '12 34')).rejects.toThrow('MFA_CODE_INVALID');
  expect(mockMfa.challengeAndVerify).not.toHaveBeenCalled();
  mockMfa.challengeAndVerify.mockResolvedValue({ data: null, error: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } });
  await expect(verifyCode('f1', '123 456')).rejects.toThrow('MFA_CODE_INVALID');
  expect(mockMfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '123456' });
  expect((mfaError({ code: 'mfa_challenge_expired' }) as Error).message).toBe('MFA_CODE_EXPIRED');
  const other = { code: 'something_else' };
  expect(mfaError(other)).toBe(other);
});
