import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Navigate, Outlet } from 'react-router';
import i18n from '../../../lib/i18n';
import { StaffContext, type StaffUser } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { SectionSwitch } from '../../HeaderControls';
import { AdminLayout } from '../AdminLayout';
import { RequireSuperAdmin } from '../RequireSuperAdmin';

const admin: StaffUser = { userId: 's', email: 's@test', kind: { isAdmin: true } as const };

const routes = (user: StaffUser) => [{
  element: <StaffContext.Provider value={user}><SectionSwitch /><Outlet /></StaffContext.Provider>,
  children: [
    { path: '/requests', element: <div>queue-page</div> },
    {
      path: '/admin',
      element: <RequireSuperAdmin />,
      children: [{
        element: <AdminLayout />,
        children: [
          { index: true, element: <Navigate to="categories" replace /> },
          { path: 'categories', element: <div>categories-page</div> },
          { path: 'rules', element: <div>rules-page</div> },
        ],
      }],
    },
  ],
}];

beforeEach(() => { void i18n.changeLanguage('en'); });

test('a super admin opens the Control Center from the header and moves between sections', async () => {
  const user = userEvent.setup();
  renderRoutes(routes(admin), '/requests');
  expect(screen.getByText('queue-page')).toBeInTheDocument();
  await user.click(screen.getByLabelText(i18n.t('header.controlCenter')));
  expect(await screen.findByText('categories-page')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: i18n.t('admin.nav.categories') })).toHaveAttribute('data-active');
  await user.click(screen.getByRole('link', { name: i18n.t('admin.nav.rules') }));
  expect(await screen.findByText('rules-page')).toBeInTheDocument();
  await user.click(screen.getByLabelText(i18n.t('header.requests')));
  expect(await screen.findByText('queue-page')).toBeInTheDocument();
});

test('the Records item is in the Control Center menu for the super admin', async () => {
  renderRoutes(routes(admin), '/admin/categories');
  expect(await screen.findByRole('link', { name: i18n.t('admin.nav.records') })).toHaveAttribute('href', '/admin/records');
});
