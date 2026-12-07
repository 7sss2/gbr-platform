import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  categoryDraftsCount, loadCategory, replaceRequirements, saveCategory, type Category,
} from '../../../lib/admin/categories';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { CategoryPage } from '../CategoryPage';

vi.mock('../../../lib/admin/categories', () => ({
  loadCategory: vi.fn(), saveCategory: vi.fn(), replaceRequirements: vi.fn(), categoryDraftsCount: vi.fn(),
}));

const cat = (over: Partial<Category> = {}): Category => ({
  id: 'c1', slug: 'sport', name: { en: 'Sport', ru: 'Спорт' }, description: {}, feeIndividual: 15000,
  feeOrganization: 50000, currency: 'USD', minWitnesses: 2, active: true, updatedAt: 't1', requirementCount: 1, ...over,
});

const render = (route: string) => renderRoutes([
  { path: '/admin/categories/new', element: <CategoryPage key="new" /> },
  { path: '/admin/categories/:id', element: <CategoryPage /> },
  { path: '/admin/categories', element: <div>list-page</div> },
], route);

const field = (name: string) => screen.getByLabelText(new RegExp(`^${name}`));

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(loadCategory).mockResolvedValue({
    category: cat(),
    requirements: [{ evidence_type: 'video', min_count: 1, required: true, description: { en: 'Full attempt', ru: 'Вся попытка' } }],
  });
  vi.mocked(saveCategory).mockImplementation(async (id, input) => cat({ id: id ?? 'new1', ...input, updatedAt: 't2' }));
  vi.mocked(replaceRequirements).mockResolvedValue('t3');
  vi.mocked(categoryDraftsCount).mockResolvedValue(4);
});

test('a new category needs EN and RU names, accepts a comma in fees and opens after saving', async () => {
  const user = userEvent.setup();
  render('/admin/categories/new');
  await user.type(field(`${i18n.t('admin.category.name')} · EN`), 'Music');
  await user.type(field(i18n.t('admin.category.slug')), 'music');
  await user.type(field(i18n.t('admin.category.feeIndividual')), '150,50');
  await user.type(field(i18n.t('admin.category.feeOrganization')), '500');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.problems.translation'))).toBeInTheDocument();
  expect(saveCategory).not.toHaveBeenCalled();

  await user.click(screen.getByRole('tab', { name: /RU/ }));
  await user.type(field(`${i18n.t('admin.category.name')} · RU`), 'Музыка');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));

  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith(null, expect.objectContaining({
    slug: 'music', name: { en: 'Music', ru: 'Музыка' }, feeIndividual: 15050, feeOrganization: 50000, active: true,
  }), null));
  expect(replaceRequirements).toHaveBeenCalledWith('new1', [], 't2');
  await waitFor(() => expect(loadCategory).toHaveBeenCalledWith('new1'));
});

test('a failed matrix save keeps the edits and the retry updates the saved category with its new token', async () => {
  const user = userEvent.setup();
  vi.mocked(replaceRequirements).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce('t4');
  render('/admin/categories/c1');
  const fee = await screen.findByDisplayValue('150');
  await user.clear(fee);
  await user.type(fee, '175');
  const count = screen.getAllByRole('textbox', { name: i18n.t('admin.category.minCount') })[0];
  await user.clear(count);
  await user.type(count, '2');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('errors.NETWORK'))).toBeInTheDocument();
  expect(screen.getByDisplayValue('175')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  await waitFor(() => expect(saveCategory).toHaveBeenLastCalledWith('c1', expect.objectContaining({ feeIndividual: 17500 }), 't2'));
  await waitFor(() => expect(replaceRequirements).toHaveBeenLastCalledWith('c1', expect.any(Array), 't2'));
});

test('changing only a fee does not rewrite the evidence matrix', async () => {
  const user = userEvent.setup();
  render('/admin/categories/c1');
  const fee = await screen.findByDisplayValue('150');
  await user.clear(fee);
  await user.type(fee, '175');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith('c1', expect.objectContaining({ feeIndividual: 17500 }), 't1'));
  await waitFor(() => expect(screen.getByRole('button', { name: i18n.t('admin.category.save') })).not.toHaveAttribute('data-loading'));
  expect(replaceRequirements).not.toHaveBeenCalled();

  // the next save uses the token returned by the category save
  await user.clear(fee);
  await user.type(fee, '180');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  await waitFor(() => expect(saveCategory).toHaveBeenLastCalledWith('c1', expect.objectContaining({ feeIndividual: 18000 }), 't2'));
  expect(replaceRequirements).not.toHaveBeenCalled();
});

test('a conflict reloads the category instead of overwriting', async () => {
  const user = userEvent.setup();
  vi.mocked(saveCategory).mockRejectedValueOnce({ message: 'CONFLICT' });
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.conflict'))).toBeInTheDocument();
  await waitFor(() => expect(loadCategory).toHaveBeenCalledTimes(2));
  expect(replaceRequirements).not.toHaveBeenCalled();
});

test('switching a category off asks for confirmation with the number of drafts', async () => {
  const user = userEvent.setup();
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByLabelText(i18n.t('admin.category.active')));
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText(i18n.t('admin.category.offBody', { count: 4 }))).toBeInTheDocument();
  await user.click(within(dialog).getByRole('button', { name: i18n.t('admin.category.offConfirm') }));
  await waitFor(() => expect(saveCategory).toHaveBeenCalledWith('c1', expect.objectContaining({ active: false }), 't1'));
});

test('the matrix offers each evidence type once and flags a negative count', async () => {
  const user = userEvent.setup();
  render('/admin/categories/c1');
  await screen.findByDisplayValue('150');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.addRequirement') }));
  const typeSelect = screen.getAllByRole('textbox', { name: i18n.t('admin.category.type') })[1];
  await user.click(typeSelect);
  // jsdom keeps Mantine's dropdown at display:none, so options are queried with hidden:true, scoped to this select's own listbox
  const listbox = within(document.getElementById(typeSelect.getAttribute('aria-controls')!)!);
  expect(listbox.queryByRole('option', { name: i18n.t('evidenceType.video'), hidden: true })).toBeNull();
  await user.click(listbox.getByRole('option', { name: i18n.t('evidenceType.photo'), hidden: true }));
  const counts = screen.getAllByRole('textbox', { name: i18n.t('admin.category.minCount') });
  await user.clear(counts[1]);
  await user.type(counts[1], '-1');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.category.save') }));
  expect(await screen.findByText(i18n.t('admin.problems.count'))).toBeInTheDocument();
  expect(saveCategory).not.toHaveBeenCalled();
});

test('leaving with unsaved changes asks first', async () => {
  const user = userEvent.setup();
  const { router } = render('/admin/categories/c1');
  const fee = await screen.findByDisplayValue('150');
  await user.type(fee, '0');
  await router.navigate('/admin/categories');
  expect(await screen.findByText(i18n.t('admin.unsaved.title'))).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: i18n.t('admin.unsaved.leave') }));
  expect(await screen.findByText('list-page')).toBeInTheDocument();
});
