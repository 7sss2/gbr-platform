import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes, type RouteObject } from 'react-router';
import { Providers } from '../Providers';

/** Renders inside Mantine + a router. With `path`, `ui` is the element of that route so useParams works. */
export function renderUi(ui: ReactElement, { route = '/', path }: { route?: string; path?: string } = {}) {
  return render(
    <Providers>
      <MemoryRouter initialEntries={[route]}>
        {path ? <Routes><Route path={path} element={ui} /></Routes> : ui}
      </MemoryRouter>
    </Providers>,
  );
}

/** Renders a data router: pages that block navigation with useBlocker need one. */
export function renderRoutes(routes: RouteObject[], route = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [route] });
  return { router, ...render(<Providers><RouterProvider router={router} /></Providers>) };
}
