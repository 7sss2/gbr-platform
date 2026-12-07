import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { inviteStaff, loadStaff, setRoles, type StaffMember } from '../../../lib/admin/staff';
import i18n from '../../../lib/i18n';
import { StaffContext } from '../../../lib/staffContext';
import { renderRoutes } from '../../../test/render';
import { StaffPage } from '../StaffPage';

vi.mock('../../../lib/admin/staff', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/admin/staff')>()),
  loadStaff: vi.fn(), setRoles: vi.fn(), inviteStaff: vi.fn(),
}));

const m = (userId: string, roles: StaffMember['roles'], over: Partial<StaffMember> = {}): StaffMember => ({
  userId, email: `${userId}@gbr.test`, name: null, roles, countryCode: null, lastSignInAt: '2026-10-01T10:00:00Z',
  invitedAt: null, mfaEnabled: true, openCases: 0, hasPassword: true, ...over,
});
const me = { userId: 'me', email: 'me@gbr.test', kind: { isAdmin: true } as const };

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadStaff).mockResolvedValue([
    m('me', ['super_admin'], { name: 'Me Admin' }),
    m('ann', ['super_admin'], { name: 'Anna Admin' }),
    m('new', ['super_admin'], { lastSignInAt: null, mfaEnabled: false, invitedAt: '2026-10-12T10:00:00Z' }),
    // opened the invitation link (signed in once) but never finished /welcome
    m('half', ['super_admin'], { mfaEnabled: false, invitedAt: '2026-10-12T10:00:00Z', hasPassword: false }),
  ]);
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'u9', status: 'invited' });
  vi.mocked(setRoles).mockResolvedValue([]);
});

const render = () => renderRoutes([{
  path: '/admin/staff',
  element: <StaffContext.Provider value={me}><StaffPage /></StaffContext.Provider>,
}], '/admin/staff');

test('lists staff with roles, MFA and pending invitations; search narrows the list', async () => {
  const user = userEvent.setup();
  render();
  expect(await screen.findByText('Anna Admin')).toBeInTheDocument();
  expect(screen.getAllByText(i18n.t('admin.staff.notSignedIn'))).toHaveLength(2);
  await user.type(screen.getByLabelText(i18n.t('admin.staff.search')), 'anna');
  expect(screen.queryByText('Me Admin')).toBeNull();
  expect(screen.getByText('Anna Admin')).toBeInTheDocument();
});

test('the invitation offers only the admin role and reports the result', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.staff.invite') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('checkbox')).toBeNull();
  expect(within(dialog).getByText(new RegExp(i18n.t('role.super_admin')))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.staff.inviteSend') }));
  expect(await within(dialog).findByText(i18n.t('admin.problems.email'))).toBeInTheDocument();
  await user.type(within(dialog).getByLabelText(new RegExp(i18n.t('admin.staff.inviteEmail'))), 'Officer@Example.org ');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.staff.inviteSend') }));
  await waitFor(() => expect(inviteStaff).toHaveBeenCalledWith({ email: 'officer@example.org', locale: 'en' }));
  expect(await screen.findByText(i18n.t('admin.staff.invited', { email: 'officer@example.org' }))).toBeInTheDocument();
  expect(loadStaff).toHaveBeenCalledTimes(2);
});

test('an admin cannot remove their own super admin role', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: /Me Admin/ }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText(i18n.t('admin.staff.selfAdmin'))).toBeInTheDocument();
  expect(within(drawer).getByRole('button', { name: i18n.t('admin.staff.removeAll') })).toBeDisabled();
});

test('removing all roles from another admin asks first, then removes access', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: /Anna Admin/ }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).queryByRole('checkbox')).toBeNull();
  await user.click(within(drawer).getByRole('button', { name: i18n.t('admin.staff.removeAll') }));
  expect(setRoles).not.toHaveBeenCalled();
  await screen.findByText(i18n.t('admin.staff.removeAllBody', { email: 'ann@gbr.test' }));
  await user.click(screen.getAllByRole('button', { name: i18n.t('admin.staff.removeAll'), hidden: true }).at(-1)!);
  await waitFor(() => expect(setRoles).toHaveBeenCalledWith('ann', []));
});

test('a pending invitee can get the invitation again', async () => {
  const user = userEvent.setup();
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'new', status: 'reinvited' });
  render();
  await user.click(await screen.findByRole('button', { name: /new@gbr\.test/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.staff.resend') }));
  await waitFor(() => expect(inviteStaff).toHaveBeenCalledWith({
    email: 'new@gbr.test', locale: 'en',
  }));
});

test('an invitee who opened the link but never chose a password can get the invitation again', async () => {
  const user = userEvent.setup();
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'half', status: 'reinvited' });
  render();
  await user.click(await screen.findByRole('button', { name: /half@gbr\.test/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.staff.resend') }));
  await waitFor(() => expect(inviteStaff).toHaveBeenCalledWith({
    email: 'half@gbr.test', locale: 'en',
  }));
  expect(await screen.findByText(i18n.t('admin.staff.reinvited', { email: 'half@gbr.test' }))).toBeInTheDocument();
});

test('a signed-in member with a password has no resend button', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: /Anna Admin/ }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).queryByRole('button', { name: i18n.t('admin.staff.resend') })).toBeNull();
});

test('the resend toast follows the returned status', async () => {
  const user = userEvent.setup();
  vi.mocked(inviteStaff).mockResolvedValue({ user_id: 'new', status: 'roles_granted' });
  render();
  await user.click(await screen.findByRole('button', { name: /new@gbr\.test/ }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.staff.resend') }));
  expect(await screen.findByText(i18n.t('admin.staff.rolesGranted', { email: 'new@gbr.test' }))).toBeInTheDocument();
});
