import { screen } from '@testing-library/react';
import i18n from '../../lib/i18n';
import { homePath } from '../../lib/staff';
import { notificationLink } from '../../lib/notifications';
import { renderRoutes } from '../../test/render';
import { RequireStaff } from '../RequireStaff';

vi.mock('../../lib/session', () => ({ useSession: () => ({ session: { user: { id: 'u1', email: 'u@test' } }, loading: false }), signOut: vi.fn() }));
vi.mock('../../lib/staff', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/staff')>()),
  useStaff: () => ({ kind: null, mfa: null, error: null, loading: false, refresh: vi.fn() }),
}));

test('a user without the admin role hitting /requests gets the no-access page', async () => {
  void i18n.changeLanguage('en');
  renderRoutes([{ element: <RequireStaff />, children: [{ path: '/requests', element: <div>requests-list</div> }] }], '/requests');
  expect(await screen.findByText(i18n.t('auth.noAccessTitle'))).toBeInTheDocument();
  expect(screen.queryByText('requests-list')).toBeNull();
});

test('home is the request list and a request_new notification links to the request', () => {
  expect(homePath()).toBe('/requests');
  expect(notificationLink({ id: 'n', type: 'request_new', payload: { request_id: 'r9' }, created_at: '', read_at: null }))
    .toBe('/requests/r9');
});
