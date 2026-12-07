import { Navigate } from 'react-router';
import { homePath } from '../lib/staff';

export function HomeRedirect() {
  return <Navigate to={homePath()} replace />;
}
