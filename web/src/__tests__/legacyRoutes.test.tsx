import { screen } from '@testing-library/react';
import { legacyRoutes } from '../legacyRoutes';
import { renderRoutes } from '../test/render';

test.each(['/queue', '/case/x', '/case/x/evidence/f1', '/admin/payments'])(
  'the removed page %s redirects to the request list',
  async (path) => {
    const { router } = renderRoutes([...legacyRoutes, { path: '/requests', element: <p>requests page</p> }], path);
    expect(await screen.findByText('requests page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/requests');
  },
);
