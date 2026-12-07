import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { loadCategories, type Category } from '../../../lib/admin/categories';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { CategoriesPage } from '../CategoriesPage';

vi.mock('../../../lib/admin/categories', () => ({ loadCategories: vi.fn() }));

const cat = (over: Partial<Category> = {}): Category => ({
  id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {}, feeIndividual: 15000,
  feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true, updatedAt: 't1', requirementCount: 3, ...over,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCategories).mockResolvedValue([
    cat(), cat({ id: 'c2', slug: 'old', name: { en: 'Old', ru: 'Старая' }, active: false }),
  ]);
});

const render = () => renderRoutes([
  { path: '/admin/categories', element: <CategoriesPage /> },
  { path: '/admin/categories/:id', element: <div>edit-page</div> },
  { path: '/admin/categories/new', element: <div>new-page</div> },
], '/admin/categories');

test('lists active categories with fees, shows switched-off ones on request and opens one', async () => {
  const user = userEvent.setup();
  render();
  expect(await screen.findByText('Sport')).toBeInTheDocument();
  expect(screen.getByText('150 / 500 USD')).toBeInTheDocument();
  expect(screen.queryByText('Old')).toBeNull();
  await user.click(screen.getByLabelText(i18n.t('admin.categories.showOff')));
  expect(screen.getByText('Old')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.categories.off'))).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Sport' }));
  expect(await screen.findByText('edit-page')).toBeInTheDocument();
});

test('names follow the interface language', async () => {
  await i18n.changeLanguage('ru');
  render();
  expect(await screen.findByText('Спорт')).toBeInTheDocument();
});

test('"New category" opens the empty form', async () => {
  const user = userEvent.setup();
  render();
  await user.click(await screen.findByRole('link', { name: i18n.t('admin.categories.new') }));
  expect(await screen.findByText('new-page')).toBeInTheDocument();
});
