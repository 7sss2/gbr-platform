import { Container } from '@mantine/core';
import { useMemo } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { useSession } from '../lib/session';
import { gateState, useStaff } from '../lib/staff';
import { StaffContext, type StaffUser } from '../lib/staffContext';
import { MfaPage } from '../pages/MfaPage';
import { NoAccessPage } from '../pages/NoAccessPage';
import { ErrorState, Loading } from './LoadState';

export function RequireStaff() {
  const { session, loading: sessionLoading } = useSession();
  const userId = session?.user.id ?? null;
  const staff = useStaff(userId);
  const location = useLocation();
  const user = useMemo<StaffUser | null>(
    () => (userId && staff.kind ? { userId, email: session?.user.email ?? '', kind: staff.kind } : null),
    [userId, session?.user.email, staff.kind],
  );
  const gate = gateState({
    sessionLoading, hasSession: !!session, staffLoading: staff.loading, error: staff.error, kind: staff.kind, mfa: staff.mfa,
  });

  if (gate === 'loading') return <Loading />;
  if (gate === 'login') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (gate === 'error') return <Container py="xl"><ErrorState error={staff.error} onRetry={staff.refresh} /></Container>;
  if (gate === 'no-access') return <NoAccessPage />;
  if (gate === 'mfa') return <MfaPage state={staff.mfa ?? { step: 'enroll', factorId: null }} onDone={staff.refresh} />;
  return (
    <StaffContext.Provider value={user}>
      <Outlet />
    </StaffContext.Provider>
  );
}
