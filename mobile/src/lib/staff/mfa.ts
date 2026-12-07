import { supabase } from '../supabase';
import { mfaStep, type FactorLike, type MfaState, type MfaStep } from '../../../../shared/staff/mfa';

export { mfaStep, type FactorLike, type MfaState, type MfaStep };

export interface Enrollment { factorId: string; qr: string; secret: string }

export async function loadMfaState(): Promise<MfaState> {
  const [aal, factors] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  return mfaStep(aal.data.currentLevel, factors.data.all);
}

/** Auth returns the QR as `data:image/svg+xml;utf-8,<svg…>`; SvgXml needs the bare markup. */
export function qrSvg(dataUrl: string): string {
  const raw = dataUrl.replace(/^data:image\/svg\+xml;(?:charset=)?utf-?8,/i, '');
  return raw.startsWith('%3C') ? decodeURIComponent(raw) : raw;
}

const MFA_CODES: Record<string, string> = {
  mfa_verification_failed: 'MFA_CODE_INVALID',
  mfa_verification_rejected: 'MFA_CODE_INVALID',
  mfa_challenge_expired: 'MFA_CODE_EXPIRED',
  over_request_rate_limit: 'RATE_LIMITED',
};

/** Auth errors carry lower-case codes; translate the ones a user can act on into error keys. */
export function mfaError(e: unknown): unknown {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && MFA_CODES[code] ? new Error(MFA_CODES[code]) : e;
}

export async function startEnroll(now = Date.now()): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) throw list.error;
  for (const f of list.data.all) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  // friendly names must be unique per user
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `GBR ${now}` });
  if (error) throw mfaError(error);
  return { factorId: data.id, qr: qrSvg(data.totp.qr_code), secret: data.totp.secret };
}

export async function verifyCode(factorId: string, code: string): Promise<void> {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) throw new Error('MFA_CODE_INVALID');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
  if (error) throw mfaError(error);
}
