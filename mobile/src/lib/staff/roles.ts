import { useEffect, useState } from 'react';
import { staffKind, type StaffKind, type StaffRole } from '../../../../shared/staff/roles';
import { useSession } from '../session';
import { supabase } from '../supabase';

export { staffKind };
export type { StaffKind, StaffRole };

/** Own staff_roles rows are readable at aal1, so the tab can appear before MFA. */
export async function loadStaffRoles(userId: string): Promise<StaffRole[]> {
  const { data, error } = await supabase.from('staff_roles').select('role').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r) => r.role);
}

export function useStaffKind(): { userId: string | null; kind: StaffKind | null; loading: boolean } {
  const { session, loading: sessionLoading } = useSession();
  const userId = session?.user.id ?? null;
  const [state, setState] = useState<{ userId: string | null; kind: StaffKind | null }>({ userId: null, kind: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (sessionLoading) return;
    if (!userId) {
      setState({ userId: null, kind: null });
      setLoaded(true);
      return;
    }
    let active = true;
    setLoaded(false);
    loadStaffRoles(userId)
      .then((roles) => { if (active) setState({ userId, kind: staffKind(roles) }); })
      .catch(() => { if (active) setState({ userId, kind: null }); })
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, [userId, sessionLoading]);

  const current = state.userId === userId;
  return { userId, kind: current ? state.kind : null, loading: sessionLoading || !loaded || !current };
}
