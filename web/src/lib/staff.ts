import { mfaStep, type MfaState } from '@shared/staff/mfa';
import { staffKind, type StaffKind, type StaffRole } from '@shared/staff/roles';
import { useCallback, useEffect, useState } from 'react';
import { errorCode } from './errors';
import { supabase } from './supabase';

/** Own staff_roles rows are readable at aal1, so the role check happens before MFA. */
export async function loadRoles(userId: string): Promise<StaffRole[]> {
  const { data, error } = await supabase.from('staff_roles').select('role').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r) => r.role);
}

export async function loadMfaState(): Promise<MfaState> {
  const [aal, factors] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  return mfaStep(aal.data.currentLevel, factors.data.all);
}

/** Auth returns `data:image/svg+xml;utf-8,<svg…>` with raw markup; browsers need it percent-encoded. */
export function qrImageSrc(qr: string): string {
  const raw = qr.replace(/^data:image\/svg\+xml;(?:charset=)?utf-?8,/i, '');
  const svg = raw.startsWith('%3C') ? decodeURIComponent(raw) : raw;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export interface Enrollment { factorId: string; qr: string; secret: string }

export async function startEnroll(now = Date.now()): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) throw list.error;
  // an abandoned enrolment leaves an unverified factor; remove it before starting again
  for (const f of list.data.all) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  // friendly names must be unique per user
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `GBR portal ${now}` });
  if (error) throw error;
  return { factorId: data.id, qr: qrImageSrc(data.totp.qr_code), secret: data.totp.secret };
}

export async function verifyCode(factorId: string, code: string): Promise<void> {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) throw new Error('MFA_CODE_INVALID');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
  if (error) throw error;
}

export type Gate = 'loading' | 'login' | 'error' | 'no-access' | 'mfa' | 'ready';

export function gateState(i: {
  sessionLoading: boolean; hasSession: boolean; staffLoading: boolean; error: unknown;
  kind: StaffKind | null; mfa: MfaState | null;
}): Gate {
  if (i.sessionLoading) return 'loading';
  if (!i.hasSession) return 'login';
  if (i.staffLoading) return 'loading';
  if (i.error) return 'error';
  if (!i.kind) return 'no-access';
  return i.mfa?.step === 'ready' ? 'ready' : 'mfa';
}

interface StaffState { userId: string | null; kind: StaffKind | null; mfa: MfaState | null; error: unknown }

/** Roles and MFA level of the signed-in user. Re-checked on window focus: aal lives in the access token. */
export function useStaff(userId: string | null) {
  const [state, setState] = useState<StaffState>({ userId: null, kind: null, mfa: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    Promise.all([loadRoles(userId), loadMfaState()]).then(
      ([roles, mfa]) => { if (active) setState({ userId, kind: staffKind(roles), mfa, error: null }); },
      (error: unknown) => {
        if (!active) return;
        // a dead session cannot recover by retrying: drop it so the gate sends the user to sign in
        if (errorCode(error) === 'UNAUTHENTICATED') {
          void supabase.auth.signOut({ scope: 'local' });
          return;
        }
        // a failed refresh keeps the last good data for this user; the error is fatal only without it
        setState((prev) => (prev.userId === userId && !prev.error ? prev : { userId, kind: null, mfa: null, error }));
      },
    );
    return () => { active = false; };
  }, [userId, tick]);

  useEffect(() => {
    const onFocus = () => setTick((n) => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const current = state.userId === userId;
  return {
    kind: current ? state.kind : null,
    mfa: current ? state.mfa : null,
    error: current ? state.error : null,
    loading: !!userId && !current,
    refresh,
  };
}

export function homePath(): '/requests' {
  return '/requests';
}
