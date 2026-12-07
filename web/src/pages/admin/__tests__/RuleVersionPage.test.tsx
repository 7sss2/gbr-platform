import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  loadRuleVersion, publishRuleVersion, ruleDraftsAffected, saveRuleVersion,
} from '../../../lib/admin/rules';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { RuleVersionPage } from '../RuleVersionPage';

vi.mock('../../../lib/admin/rules', () => ({
  loadRuleVersion: vi.fn(), saveRuleVersion: vi.fn(), publishRuleVersion: vi.fn(), ruleDraftsAffected: vi.fn(),
}));

const render = (route: string) => renderRoutes([
  { path: '/admin/rules/new', element: <RuleVersionPage key="new" /> },
  { path: '/admin/rules/:id', element: <RuleVersionPage /> },
], route);

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(ruleDraftsAffected).mockResolvedValue(7);
  vi.mocked(publishRuleVersion).mockResolvedValue(7);
});

test('a published version is read-only and can seed a new version', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'p1', version: '1.0', body: { en: 'Old rules', ru: 'Старые правила' }, publishedAt: '2026-01-01T00:00:00Z' });
  render('/admin/rules/p1');
  expect(await screen.findByText('Old rules')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: i18n.t('admin.rules.save') })).toBeNull();
  await user.click(screen.getByRole('link', { name: i18n.t('admin.rules.newFrom') }));
  expect(await screen.findByDisplayValue('Old rules')).toBeInTheDocument();
  expect(screen.getByLabelText(new RegExp(`^${i18n.t('admin.rules.version')}`))).toHaveValue('');
});

test('a draft is saved, then published after a confirmation that counts the drafts to re-accept', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'd1', version: '2.0', body: { en: 'New', ru: 'Новые' }, publishedAt: null });
  vi.mocked(saveRuleVersion).mockImplementation(async (id, version, body) => ({ id: id ?? 'd1', version, body, publishedAt: null }));
  render('/admin/rules/d1');
  const body = await screen.findByDisplayValue('New');
  await user.type(body, ' rules');
  expect(screen.getByRole('button', { name: i18n.t('admin.rules.publish') })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.save') }));
  await waitFor(() => expect(saveRuleVersion).toHaveBeenCalledWith('d1', '2.0', { en: 'New rules', ru: 'Новые' }));
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.publish') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(i18n.t('admin.rules.publishBody', { count: 7 }))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.rules.publishConfirm') }));
  await waitFor(() => expect(publishRuleVersion).toHaveBeenCalledWith('d1'));
  expect(await screen.findByText(i18n.t('admin.rules.publishedNote', { count: 7 }))).toBeInTheDocument();
});

test('publishing without the Russian text shows the server reason', async () => {
  const user = userEvent.setup();
  vi.mocked(loadRuleVersion).mockResolvedValue({ id: 'd1', version: '2.0', body: { en: 'New' }, publishedAt: null });
  vi.mocked(publishRuleVersion).mockRejectedValue({ message: 'RULES_TEXT_MISSING' });
  render('/admin/rules/d1');
  await screen.findByDisplayValue('New');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.rules.publish') }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: i18n.t('admin.rules.publishConfirm') }));
  expect(await screen.findByText(i18n.t('errors.RULES_TEXT_MISSING'))).toBeInTheDocument();
});
