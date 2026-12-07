import { Navigate, type RouteObject } from 'react-router';

/** Bookmarks to the removed case review and payments pages land on the request list. */
export const legacyRoutes: RouteObject[] = ['queue', 'case/*', 'admin/payments'].map((path) => ({
  path,
  element: <Navigate to="/requests" replace />,
}));
