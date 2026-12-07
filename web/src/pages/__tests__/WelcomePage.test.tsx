import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import i18n from '../../lib/i18n';
import { getCurrentPolicy } from '../../lib/consent';
import { completeWelcome, hasUnfinishedWelcome, verifyInvite } from '../../lib/welcome';
import { renderRoutes } from '../../test/render';
import { WelcomePage } from '../WelcomePage';

vi.mock('../../lib/welcome', () => ({ verifyInvite: vi.fn(), completeWelcome: vi.fn(), hasUnfinishedWelcome: vi.fn() }));
vi.mock('../../lib/consent', () => ({ getCurrentPolicy: vi.fn() }));

const render = (route: string) => renderRoutes([
  { path: '/welcome', element: <WelcomePage /> },
  { path: '/requests', element: <div>requests-page</div> },
], route);

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(verifyInvite).mockResolvedValue();
  vi.mocked(completeWelcome).mockResolvedValue();
  vi.mocked(hasUnfinishedWelcome).mockResolvedValue(false);
  vi.mocked(getCurrentPolicy).mockResolvedValue({ version: 'v1', url: '/privacy' });
});

test('after the link is verified the invitee sets name, password, language and consent, then goes on to the portal', async () => {
  const user = userEvent.setup();
  render('/welcome?token_hash=abc&type=invite');
  const name = await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`));
  expect(verifyInvite).toHaveBeenCalledWith('abc', 'invite');
  await user.type(name, '  Anna Expert ');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.password')}`)), 'longpass1');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.passwordRepeat')}`)), 'longpass2');
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  expect(await screen.findByText(i18n.t('welcome.passwordMismatch'))).toBeInTheDocument();
  expect(completeWelcome).not.toHaveBeenCalled();

  const repeat = screen.getByLabelText(new RegExp(`^${i18n.t('welcome.passwordRepeat')}`));
  await user.clear(repeat);
  await user.type(repeat, 'longpass1');
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  expect(await screen.findByText(i18n.t('welcome.consentRequired'))).toBeInTheDocument();
  expect(completeWelcome).not.toHaveBeenCalled();

  await user.click(screen.getByRole('checkbox', { name: i18n.t('consent.checkbox') }));
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  await waitFor(() => expect(completeWelcome).toHaveBeenCalledWith(
    { fullName: 'Anna Expert', password: 'longpass1', locale: 'en', policyVersion: 'v1' }));
  expect(await screen.findByText('requests-page')).toBeInTheDocument();
});

test('an expired link explains what to do', async () => {
  vi.mocked(verifyInvite).mockRejectedValue({ code: 'otp_expired', message: 'expired' });
  render('/welcome?token_hash=old&type=invite');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
});

test('without a token nothing is verified', async () => {
  render('/welcome');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
  expect(verifyInvite).not.toHaveBeenCalled();
});

test('a recovery link (re-sent invitation) is verified as recovery', async () => {
  render('/welcome?token_hash=rec&type=recovery');
  expect(await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`))).toBeInTheDocument();
  expect(verifyInvite).toHaveBeenCalledWith('rec', 'recovery');
});

test('a reload after the link was used shows the form while the signed-in invitee has not chosen a password', async () => {
  vi.mocked(verifyInvite).mockRejectedValue({ code: 'otp_expired', message: 'expired' });
  vi.mocked(hasUnfinishedWelcome).mockResolvedValue(true);
  render('/welcome?token_hash=used&type=invite');
  expect(await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`))).toBeInTheDocument();
  expect(screen.queryByText(i18n.t('errors.INVITE_EXPIRED'))).not.toBeInTheDocument();
});

test('reopening a used link after finishing the welcome shows the expired-link notice', async () => {
  vi.mocked(verifyInvite).mockRejectedValue({ code: 'otp_expired', message: 'expired' });
  vi.mocked(hasUnfinishedWelcome).mockResolvedValue(false);
  render('/welcome?token_hash=used&type=invite');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
  expect(screen.queryByLabelText(new RegExp(`^${i18n.t('welcome.name')}`))).not.toBeInTheDocument();
});

test('an unknown link type is not verified', async () => {
  render('/welcome?token_hash=x&type=signup');
  expect(await screen.findByText(i18n.t('errors.INVITE_EXPIRED'))).toBeInTheDocument();
  expect(verifyInvite).not.toHaveBeenCalled();
});

test('a failed finish (CONSENT_REQUIRED or no connection) keeps the form open for another try', async () => {
  const user = userEvent.setup();
  vi.mocked(completeWelcome).mockRejectedValueOnce({ message: 'CONSENT_REQUIRED' }).mockResolvedValueOnce();
  render('/welcome?token_hash=abc2&type=invite');
  await user.type(await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`)), 'Anna');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.password')}`)), 'longpass1');
  await user.type(screen.getByLabelText(new RegExp(`^${i18n.t('welcome.passwordRepeat')}`)), 'longpass1');
  await user.click(screen.getByRole('checkbox', { name: i18n.t('consent.checkbox') }));
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  expect(await screen.findByText(i18n.t('errors.CONSENT_REQUIRED'))).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('welcome.submit') }));
  expect(await screen.findByText('requests-page')).toBeInTheDocument();
  expect(completeWelcome).toHaveBeenCalledTimes(2);
});

test('the welcome page shows the brand logo once', async () => {
  render('/welcome?token_hash=abc&type=invite');
  await screen.findByLabelText(new RegExp(`^${i18n.t('welcome.name')}`));
  expect(screen.getAllByRole('img', { name: 'Global Best of Records' })).toHaveLength(1);
});
