import { supabase } from './supabase';

export type ConsentPurpose = 'pd_processing' | 'public_registry';

export interface ConsentStatus {
  currentVersion: string;
  pdProcessing: boolean;
  publicRegistry: boolean;
}

export async function getConsentStatus(): Promise<ConsentStatus> {
  const { data, error } = await supabase.rpc('consent_status');
  if (error) throw error;
  const s = data as { current_version: string; pd_processing: boolean; public_registry: boolean };
  return { currentVersion: s.current_version, pdProcessing: s.pd_processing, publicRegistry: s.public_registry };
}

export async function giveConsent(purpose: ConsentPurpose, version: string): Promise<void> {
  const { error } = await supabase.rpc('consent_give', { p_purpose: purpose, p_version: version });
  if (error) throw error;
}

export async function withdrawConsent(purpose: ConsentPurpose): Promise<void> {
  const { error } = await supabase.rpc('consent_withdraw', { p_purpose: purpose });
  if (error) throw error;
}

/** The latest published policy version (public). */
export async function getCurrentPolicy(): Promise<{ version: string; url: string }> {
  const { data, error } = await supabase.from('policy_versions').select('version, url').order('published_at', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('NOT_FOUND');
  return data;
}
