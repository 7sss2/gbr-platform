export type MfaStep = 'enroll' | 'verify' | 'ready';
export interface MfaState { step: MfaStep; factorId: string | null }
export interface FactorLike { id: string; factor_type: string; status: string }

export function mfaStep(currentLevel: string | null, factors: FactorLike[]): MfaState {
  const verified = factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (currentLevel === 'aal2') return { step: 'ready', factorId: verified?.id ?? null };
  return verified ? { step: 'verify', factorId: verified.id } : { step: 'enroll', factorId: null };
}
