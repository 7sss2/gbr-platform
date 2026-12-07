import type { StaffKind } from '@shared/staff/roles';
import { createContext, useContext } from 'react';

export interface StaffUser { userId: string; email: string; kind: StaffKind }

export const StaffContext = createContext<StaffUser | null>(null);

export function useStaffUser(): StaffUser {
  const user = useContext(StaffContext);
  if (!user) throw new Error('useStaffUser must be used inside RequireStaff');
  return user;
}
