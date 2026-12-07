import { screen, within } from '@testing-library/react';
import { loadRuleVersions } from '../../../lib/admin/rules';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { RulesPage } from '../RulesPage';

vi.mock('../../../lib/admin/rules', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/admin/rules')>()),
  loadRuleVersions: vi.fn(),
}));

test('lists drafts first and marks the current version', async () => {
  void i18n.changeLanguage('en');
  vi.mocked(loadRuleVersions).mockResolvedValue([
    { id: 'a', version: '1.0', body: {}, publishedAt: '2026-01-01T00:00:00Z' },
    { id: 'b', version: '1.1', body: {}, publishedAt: null },
  ]);
  renderRoutes([{ path: '/admin/rules', element: <RulesPage /> }], '/admin/rules');
  const rows = await screen.findAllByRole('row');
  expect(within(rows[1]).getByText('1.1')).toBeInTheDocument();
  expect(within(rows[1]).getByText(i18n.t('admin.rules.draft'))).toBeInTheDocument();
  expect(within(rows[2]).getByText(i18n.t('admin.rules.current'))).toBeInTheDocument();
});
