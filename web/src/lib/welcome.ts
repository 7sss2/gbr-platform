import { giveConsent } from './consent';
import { supabase } from './supabase';

export type WelcomeLinkType = 'invite' | 'recovery';

const verifications = new Map<string, Promise<void>>();

/**
 * The link token is single-use: verify it once per page load even if React runs the effect twice.
 * `invite` is the first invitation; `recovery` is a re-sent one for an invitee who opened a link but never chose a password.
 */
export function verifyInvite(tokenHash: string, type: WelcomeLinkType): Promise<void> {
  const key = `${type}:${tokenHash}`;
  let p = verifications.get(key);
  if (!p) {
    p = supabase.auth.verifyOtp({ token_hash: tokenHash, type }).then(({ error }) => {
      if (error) throw error;
    });
    verifications.set(key, p);
  }
  return p;
}

/**
 * A reload of /welcome after the link was used: the token is spent, but an invitee who is still signed in and has
 * not chosen a password may finish. Once `password_set` is there, a used link is just expired.
 */
export async function hasUnfinishedWelcome(): Promise<boolean> {
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  return !!user?.invited_at && user.user_metadata?.password_set !== true;
}

/**
 * Order matters (spec 5.1): the profile write needs a current pd_processing consent, so consent comes first.
 * The password and its `password_set` marker come last: the marker turns a reload of a used link into "expired",
 * so any earlier failure (network, CONSENT_REQUIRED) leaves the welcome retryable, also after a reload.
 * `password_set` tells the server an invitee chose a password (GoTrue stores a random hash when an invite link is
 * verified); see public.auth_user_has_password.
 */
export async function completeWelcome(
  input: { fullName: string; password: string; locale: 'en' | 'ru'; policyVersion: string },
): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) throw new Error('NO_USER');
  await giveConsent('pd_processing', input.policyVersion); // idempotent on a retry
  const { error: profileError } = await supabase.from('profiles')
    .update({ full_name: input.fullName.trim(), locale: input.locale }).eq('id', userId);
  if (profileError) throw profileError;
  let { error } = await supabase.auth.updateUser({ password: input.password, data: { password_set: true } });
  if (error?.code === 'same_password') {
    // the password was set on a previous attempt; make sure the marker is there
    ({ error } = await supabase.auth.updateUser({ data: { password_set: true } }));
  }
  if (error) throw error;
}
