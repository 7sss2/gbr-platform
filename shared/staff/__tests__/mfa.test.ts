import { mfaStep } from '../mfa';

test('mfaStep picks enroll, verify or ready', () => {
  const verified = { id: 'f1', factor_type: 'totp', status: 'verified' };
  const unverified = { id: 'f0', factor_type: 'totp', status: 'unverified' };
  expect(mfaStep('aal1', [])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep('aal1', [unverified])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep('aal1', [verified])).toEqual({ step: 'verify', factorId: 'f1' });
  expect(mfaStep('aal2', [verified])).toEqual({ step: 'ready', factorId: 'f1' });
});
