import { Navigate } from 'react-router';

/** /admin opens the first Control Center page. */
export function AdminHome() {
  return <Navigate to="categories" replace />;
}
