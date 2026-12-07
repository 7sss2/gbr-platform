import { fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../../lib/i18n';
import { getConsentStatus, giveConsent } from '../../lib/consent';
import { signOut } from '../../lib/session';
import { renderUi } from '../../test/render';
import { RequireConsent } from '../RequireConsent';

vi.mock('../../lib/consent', () => ({ getConsentStatus: vi.fn(), giveConsent: vi.fn() }));
vi.mock('../../lib/session', () => ({ useSession: () => ({ session: { user: { id: 'u1' } }, loading: false }), signOut: vi.fn() }));

const status = (pdProcessing: boolean) => ({ currentVersion: 'v2', pdProcessing, publicRegistry: false });

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(giveConsent).mockReset();
  vi.mocked(giveConsent).mockResolvedValue(undefined);
});

const ui = () => renderUi(<RequireConsent><p>staff area</p></RequireConsent>);

test('without consent the consent screen replaces the children', async () => {
  vi.mocked(getConsentStatus).mockResolvedValue(status(false));
  ui();
  expect(await screen.findByRole('button', { name: i18n.t('consent.accept') })).toBeInTheDocument();
  expect(screen.queryByText('staff area')).toBeNull();
});

test('Accept gives pd_processing for the current version and then shows the children', async () => {
  vi.mocked(getConsentStatus).mockResolvedValue(status(false));
  ui();
  const accept = await screen.findByRole('button', { name: i18n.t('consent.accept') });
  expect(accept).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(accept);
  expect(await screen.findByText('staff area')).toBeInTheDocument();
  expect(giveConsent).toHaveBeenCalledWith('pd_processing', 'v2');
});

test('with consent the children render at once', async () => {
  vi.mocked(getConsentStatus).mockResolvedValue(status(true));
  ui();
  expect(await screen.findByText('staff area')).toBeInTheDocument();
  expect(giveConsent).not.toHaveBeenCalled();
});

test('a failed status load shows an error with retry, not the children', async () => {
  vi.mocked(getConsentStatus).mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(status(true));
  ui();
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('app.retry') }));
  await waitFor(() => expect(screen.getByText('staff area')).toBeInTheDocument());
});

test('the consent screen offers a way out: Sign out', async () => {
  vi.mocked(getConsentStatus).mockResolvedValue(status(false));
  ui();
  fireEvent.click(await screen.findByRole('button', { name: i18n.t('auth.signOut') }));
  expect(signOut).toHaveBeenCalled();
  expect(giveConsent).not.toHaveBeenCalled();
});
