import { safeReturnTo } from './returnTo';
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

const grantedListeners = new Set<() => void>();

/** Called when the personal-data consent was just given, so the navigation gate opens without another round trip. */
export function onPdConsentGiven(listener: () => void): () => void {
  grantedListeners.add(listener);
  return () => { grantedListeners.delete(listener); };
}

export async function giveConsent(purpose: ConsentPurpose, version: string): Promise<void> {
  const { error } = await supabase.rpc('consent_give', { p_purpose: purpose, p_version: version });
  if (error) throw error;
  if (purpose === 'pd_processing') grantedListeners.forEach((l) => l());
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

const APPLICATION_FORM = '/request/new';

/** The screen consent interrupted: a new account is caught on the auth screen or, a moment later, on the form itself. */
function interruptedDestination(pathname: string, returnTo?: string): string | null {
  if (pathname === APPLICATION_FORM) return APPLICATION_FORM;
  if (!pathname.startsWith('/auth/')) return null;
  const safe = safeReturnTo(returnTo);
  return safe === '/' ? null : safe;
}

/** Where a signed-in user must go before using the app; null leaves the navigation alone (anonymous browsing stays open). */
export function consentGate(s: { signedIn: boolean; pdProcessing: boolean | null; pathname: string; returnTo?: string }): string | null {
  if (!s.signedIn || s.pdProcessing !== false || s.pathname === '/consent') return null;
  const destination = interruptedDestination(s.pathname, s.returnTo);
  return destination ? `/consent?returnTo=${encodeURIComponent(destination)}` : '/consent';
}

/** A new user has no name yet: the profile screen is where it is entered, and the destination waits behind it. */
export function nextAfterConsent(fullName: string | null, destination?: string): string {
  if (fullName?.trim()) return destination ?? '/(tabs)/cabinet';
  return destination ? `/profile?returnTo=${encodeURIComponent(destination)}` : '/profile';
}
