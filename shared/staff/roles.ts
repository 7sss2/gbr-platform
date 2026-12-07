import type { Database } from '../database.types';

export type StaffRole = Database['public']['Enums']['staff_role'];
/** Staff is three people and all are admins: `super_admin` is the only staff role. */
export interface StaffKind { isAdmin: true }

export function staffKind(roles: readonly StaffRole[]): StaffKind | null {
  return roles.includes('super_admin') ? { isAdmin: true } : null;
}
