import { giveConsent } from '../consent';
import { supabase } from '../supabase';
import { completeWelcome, hasUnfinishedWelcome, verifyInvite } from '../welcome';

vi.mock('../consent', () => ({ giveConsent: vi.fn() }));

vi.mock('../supabase', () => {
  const eq = vi.fn();
  return {
    supabase: {
      auth: { verifyOtp: vi.fn(), updateUser: vi.fn(), getSession: vi.fn() },
      from: vi.fn(() => ({ update: vi.fn(() => ({ eq })) })),
      __eq: eq,
    },
  };
});

const profileEq = (supabase as unknown as { __eq: ReturnType<typeof vi.fn> }).__eq;

const calls: string[] = [];
beforeEach(() => {
  calls.length = 0;
  vi.mocked(supabase.auth.verifyOtp).mockReset();
  vi.mocked(supabase.auth.updateUser).mockReset();
  vi.mocked(supabase.auth.getSession).mockReset().mockResolvedValue(
    { data: { session: { user: { id: 'u1', invited_at: '2026-10-13T10:00:00Z', user_metadata: {} } } }, error: null } as never);
  profileEq.mockReset().mockImplementation(async () => { calls.push('profile'); return { error: null }; });
  vi.mocked(giveConsent).mockReset().mockImplementation(async () => { calls.push('consent'); });
});

test('a token is verified once even when asked twice (StrictMode runs effects twice)', async () => {
  vi.mocked(supabase.auth.verifyOtp).mockResolvedValue({ data: {}, error: null } as never);
  await Promise.all([verifyInvite('tok-1', 'invite'), verifyInvite('tok-1', 'invite')]);
  expect(supabase.auth.verifyOtp).toHaveBeenCalledTimes(1);
  expect(supabase.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'tok-1', type: 'invite' });
});

test('a recovery token is verified as recovery, separately from an invite token with the same hash', async () => {
  vi.mocked(supabase.auth.verifyOtp).mockResolvedValue({ data: {}, error: null } as never);
  await verifyInvite('tok-3', 'invite');
  await verifyInvite('tok-3', 'recovery');
  expect(supabase.auth.verifyOtp).toHaveBeenCalledTimes(2);
  expect(supabase.auth.verifyOtp).toHaveBeenLastCalledWith({ token_hash: 'tok-3', type: 'recovery' });
});

test('a refused token rejects with the auth error', async () => {
  vi.mocked(supabase.auth.verifyOtp).mockResolvedValue({ data: {}, error: { code: 'otp_expired', message: 'expired' } } as never);
  await expect(verifyInvite('tok-2', 'invite')).rejects.toMatchObject({ code: 'otp_expired' });
});

const sessionWith = (user: object | null) =>
  ({ data: { session: user ? { user } : null }, error: null }) as never;

test('hasUnfinishedWelcome is true only for a signed-in invitee who has not chosen a password', async () => {
  vi.mocked(supabase.auth.getSession).mockResolvedValueOnce(sessionWith({ id: 'u1', invited_at: '2026-10-13T10:00:00Z', user_metadata: {} }));
  expect(await hasUnfinishedWelcome()).toBe(true);
});

test('hasUnfinishedWelcome is false without a session, after the password was chosen, or for a member who was never invited', async () => {
  vi.mocked(supabase.auth.getSession).mockResolvedValueOnce(sessionWith(null));
  expect(await hasUnfinishedWelcome()).toBe(false);
  vi.mocked(supabase.auth.getSession).mockResolvedValueOnce(
    sessionWith({ id: 'u1', invited_at: '2026-10-13T10:00:00Z', user_metadata: { password_set: true } }));
  expect(await hasUnfinishedWelcome()).toBe(false);
  vi.mocked(supabase.auth.getSession).mockResolvedValueOnce(sessionWith({ id: 'u2', user_metadata: {} }));
  expect(await hasUnfinishedWelcome()).toBe(false);
});

const input = { fullName: ' Anna ', password: 'longpass1', locale: 'ru' as const, policyVersion: 'v1' };
const okUser = async () => { calls.push('password'); return { data: { user: { id: 'u1' } }, error: null }; };

test('completeWelcome gives consent, then saves the profile, then sets the password and its marker', async () => {
  vi.mocked(supabase.auth.updateUser).mockImplementation(okUser as never);
  await completeWelcome(input);
  expect(calls).toEqual(['consent', 'profile', 'password']);
  expect(giveConsent).toHaveBeenCalledWith('pd_processing', 'v1');
  expect(profileEq).toHaveBeenCalledWith('id', 'u1');
  expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'longpass1', data: { password_set: true } });
});

test('a password already set on a previous attempt (same_password) still sets the marker', async () => {
  vi.mocked(supabase.auth.updateUser)
    .mockResolvedValueOnce({ data: { user: null }, error: { code: 'same_password', message: 'same' } } as never)
    .mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null } as never);
  await completeWelcome({ ...input, locale: 'en' });
  expect(supabase.auth.updateUser).toHaveBeenLastCalledWith({ data: { password_set: true } });
  expect(profileEq).toHaveBeenCalledWith('id', 'u1');
});

test('another password error is thrown; no marker is set, so the form can be sent again', async () => {
  vi.mocked(supabase.auth.updateUser).mockResolvedValue({ data: { user: null }, error: { code: 'weak_password', message: 'weak' } } as never);
  await expect(completeWelcome(input)).rejects.toMatchObject({ code: 'weak_password' });
  expect(supabase.auth.updateUser).toHaveBeenCalledTimes(1);
});

test('a failed consent stops before the profile and the password; a retry finishes', async () => {
  vi.mocked(giveConsent).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  vi.mocked(supabase.auth.updateUser).mockImplementation(okUser as never);
  await expect(completeWelcome(input)).rejects.toThrow('Failed to fetch');
  expect(profileEq).not.toHaveBeenCalled();
  expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  await completeWelcome(input);
  expect(calls).toEqual(['consent', 'profile', 'password']);
});

test('CONSENT_REQUIRED on the profile leaves the password unset, so a reload can still finish', async () => {
  profileEq.mockResolvedValueOnce({ error: { code: 'P0001', message: 'CONSENT_REQUIRED' } });
  await expect(completeWelcome(input)).rejects.toMatchObject({ message: 'CONSENT_REQUIRED' });
  expect(supabase.auth.updateUser).not.toHaveBeenCalled();
});

test('without a session the welcome cannot finish', async () => {
  vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
  await expect(completeWelcome(input)).rejects.toThrow('NO_USER');
  expect(giveConsent).not.toHaveBeenCalled();
});
