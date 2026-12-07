import { callFunction } from './functions';
import { unregisterPush } from './push';
import { supabase } from './supabase';

export interface Profile { full_name: string | null; country_code: string | null; phone: string | null; locale: string }

export async function loadProfile(userId: string): Promise<Profile> {
  const { data, error } = await supabase.from('profiles').select('full_name, country_code, phone, locale').eq('id', userId).single();
  if (error) throw error;
  return data;
}

export async function saveProfile(userId: string, p: Pick<Profile, 'full_name' | 'country_code' | 'phone'>): Promise<void> {
  const { error } = await supabase.from('profiles').update({
    full_name: p.full_name?.trim() || null,
    country_code: p.country_code,
    phone: p.phone?.trim() || null,
  }).eq('id', userId);
  if (error) throw error;
}

export interface DeleteAccountResult { deleted_drafts: number; kept_applications: number; anonymised_requests: number }

/** account-delete also removes the user's push tokens on the server. */
export async function deleteAccount(): Promise<DeleteAccountResult> {
  const out = await callFunction<DeleteAccountResult>('account-delete', { body: { confirm: 'DELETE' } });
  await supabase.auth.signOut();
  return { deleted_drafts: out.deleted_drafts, kept_applications: out.kept_applications, anonymised_requests: out.anonymised_requests ?? 0 };
}

/** Removes this device's push token first (it needs the session), then ends the session. */
export async function signOut(): Promise<void> {
  await unregisterPush();
  await supabase.auth.signOut();
}

/** Asks first (the consent screen has no type-the-word field); null when the user cancelled. */
export async function confirmAndDeleteAccount(
  confirm: () => Promise<boolean>,
): Promise<DeleteAccountResult | null> {
  if (!(await confirm())) return null;
  return deleteAccount();
}
