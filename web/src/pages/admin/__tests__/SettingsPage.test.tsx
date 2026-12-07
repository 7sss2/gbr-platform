import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  addCountry, loadAdminCountries, loadSettings, renameCountry, updateSetting,
} from '../../../lib/admin/settings';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { SettingsPage } from '../SettingsPage';

vi.mock('../../../lib/admin/settings', () => ({
  loadAdminCountries: vi.fn(), addCountry: vi.fn(), renameCountry: vi.fn(), loadSettings: vi.fn(), updateSetting: vi.fn(),
}));

const settings = (formatsLocked = false) => ({
  supportEmail: 'support@example.org', recordIdFormat: 'GBR-WR-{YYYY}-{CC}-{SEQ6}',
  certificateNumberFormat: 'GBR-C-{YYYY}-{SEQ7}', formatsLocked,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadAdminCountries).mockResolvedValue([{ code: 'KZ', name: { en: 'Kazakhstan', ru: 'Казахстан' } }]);
  vi.mocked(loadSettings).mockResolvedValue(settings());
  vi.mocked(addCountry).mockResolvedValue();
  vi.mocked(renameCountry).mockResolvedValue();
  vi.mocked(updateSetting).mockResolvedValue();
});

const render = () => renderRoutes([{ path: '/admin/settings', element: <SettingsPage /> }], '/admin/settings');

test('a new country needs a two-letter code and EN + RU names', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.settings.addCountry') }));
  const dialog = await screen.findByRole('dialog');
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.code')}`)), 'fr');
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · EN`)), 'France');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  expect(await within(dialog).findByText(i18n.t('admin.problems.translation'))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('tab', { name: /RU/ }));
  await user.type(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · RU`)), 'Франция');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  await waitFor(() => expect(addCountry).toHaveBeenCalledWith('FR', { en: 'France', ru: 'Франция' }));
  await waitFor(() => expect(loadAdminCountries).toHaveBeenCalledTimes(2));
});

test('an existing country is renamed; its code is read-only', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('button', { name: `${i18n.t('admin.settings.edit')} KZ` }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.code')}`))).toHaveAttribute('readonly');
  const name = within(dialog).getByLabelText(new RegExp(`^${i18n.t('admin.settings.countryName')} · EN`));
  await user.clear(name);
  await user.type(name, 'Republic of Kazakhstan');
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.settings.save') }));
  await waitFor(() => expect(renameCountry).toHaveBeenCalledWith('KZ', { en: 'Republic of Kazakhstan', ru: 'Казахстан' }));
});

test('formats show a live example, refuse a missing placeholder and only changed settings are saved', async () => {
  const user = userEvent.setup();
  render();
  const record = await screen.findByDisplayValue('GBR-WR-{YYYY}-{CC}-{SEQ6}');
  expect(screen.getByText(i18n.t('admin.settings.example', { value: `GBR-WR-${new Date().getFullYear()}-KZ-000001` }))).toBeInTheDocument();
  await user.clear(record);
  await user.type(record, 'GBR-{{YYYY}-{{SEQ6}');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.settings.saveGeneral') }));
  expect(await screen.findByText(i18n.t('admin.problems.missing_country'))).toBeInTheDocument();
  expect(updateSetting).not.toHaveBeenCalled();

  await user.clear(record);
  await user.type(record, 'GBR-{{CC}-{{YYYY}-{{SEQ5}');
  const email = screen.getByDisplayValue('support@example.org');
  await user.clear(email);
  await user.type(email, 'help@gbr.example');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.settings.saveGeneral') }));
  await waitFor(() => expect(updateSetting).toHaveBeenCalledTimes(2));
  expect(updateSetting).toHaveBeenCalledWith('support_email', 'help@gbr.example');
  expect(updateSetting).toHaveBeenCalledWith('record_id_format', 'GBR-{CC}-{YYYY}-{SEQ5}');
});

test('locked formats are read-only with the reason', async () => {
  vi.mocked(loadSettings).mockResolvedValue(settings(true));
  render();
  expect(await screen.findByText(i18n.t('admin.settings.locked'))).toBeInTheDocument();
  expect(screen.getByDisplayValue('GBR-WR-{YYYY}-{CC}-{SEQ6}')).toHaveAttribute('readonly');
});
