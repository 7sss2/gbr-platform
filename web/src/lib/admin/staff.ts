import type { Database } from '@shared/database.types';
import { callFunction } from '../functions';
import { supabase } from '../supabase';
import { nullable } from './nullable';

export type StaffRole = Database['public']['Enums']['staff_role'];
/** Staff is three people and all are admins: super_admin is the only staff role. */
export const ADMIN_ROLE: StaffRole = 'super_admin';

export interface StaffMember {
  userId: string; email: string; name: string | null; roles: StaffRole[]; countryCode: string | null;
  lastSignInAt: string | null; invitedAt: string | null; mfaEnabled: boolean; openCases: number;
  /** false for an invitee who opened the link but never finished /welcome */
  hasPassword: boolean;
}
export interface InviteInput { email: string; locale: 'en' | 'ru' }
export type InviteStatus = 'invited' | 'reinvited' | 'roles_granted';

/** Toast for an invite result; roles_granted is yellow so the admin notices the address already had an account. */
export function inviteNotice(status: InviteStatus): { key: string; color: string } {
  return status === 'roles_granted'
    ? { key: 'admin.staff.rolesGranted', color: 'yellow' }
    : { key: `admin.staff.${status}`, color: 'teal' };
}

/** Not finished: never signed in, or opened the link without choosing a password. */
export function invitePending(m: StaffMember): boolean {
  return !m.lastSignInAt || !m.hasPassword;
}

export function filterStaff(list: StaffMember[], f: { q: string }): StaffMember[] {
  const q = f.q.trim().toLowerCase();
  return list.filter((s) =>
    (!q || s.email.toLowerCase().includes(q) || (s.name ?? '').toLowerCase().includes(q)));
}

export function adminCount(list: StaffMember[]): number {
  return list.filter((s) => s.roles.includes('super_admin')).length;
}

/** Same guards as staff_apply_roles; the UI explains them before the server refuses. */
export function removalBlock(member: StaffMember, next: StaffRole[], ctx: { selfId: string; admins: number }): 'self' | 'last' | null {
  if (!member.roles.includes('super_admin') || next.includes('super_admin')) return null;
  if (member.userId === ctx.selfId) return 'self';
  return ctx.admins <= 1 ? 'last' : null;
}

export async function loadStaff(): Promise<StaffMember[]> {
  const { data, error } = await supabase.rpc('staff_directory');
  if (error) throw error;
  return (data ?? []).map((r) => ({
    userId: r.user_id, email: r.email, name: r.full_name?.trim() || null, roles: r.roles ?? [], countryCode: r.country_code,
    lastSignInAt: r.last_sign_in_at, invitedAt: r.invited_at, mfaEnabled: r.mfa_enabled, openCases: r.open_cases,
    hasPassword: r.has_password,
  }));
}

export async function setRoles(userId: string, roles: StaffRole[]): Promise<StaffRole[]> {
  const { data, error } = await supabase.rpc('staff_set_roles', { p_user: userId, p_roles: roles, p_country: nullable<string>(null) });
  if (error) throw error;
  return data ?? [];
}

export function inviteStaff(input: InviteInput): Promise<{ user_id: string; status: InviteStatus }> {
  return callFunction('staff-invite', {
    body: { email: input.email, roles: [ADMIN_ROLE], locale: input.locale },
  });
}
