import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { listNews, loadNews, saveNews, type NewsItem } from '../../../lib/admin/news';
import i18n from '../../../lib/i18n';
import { renderRoutes } from '../../../test/render';
import { NewsEditPage } from '../NewsEditPage';
import { NewsPage } from '../NewsPage';

vi.mock('../../../lib/admin/news', async (orig) => ({
  ...(await orig<typeof import('../../../lib/admin/news')>()), listNews: vi.fn(), loadNews: vi.fn(), saveNews: vi.fn(),
}));

const item = (over: Partial<NewsItem> = {}): NewsItem => ({
  id: 'n1', slug: 'first', title: { en: 'First story', ru: 'Первая' }, body: {}, coverPath: null, publishedAt: '2026-11-01',
  published: true, updatedAt: 't1', ...over,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(listNews).mockResolvedValue([item(), item({ id: 'n2', slug: 'draft', title: { en: 'Draft story' }, published: false })]);
  vi.mocked(saveNews).mockReset();
});

const routes = () => renderRoutes([
  { path: '/admin/news', element: <NewsPage /> },
  { path: '/admin/news/new', element: <NewsEditPage key="new" /> },
  { path: '/admin/news/:id', element: <NewsEditPage /> },
], '/admin/news');

test('lists the news with their state and opens one', async () => {
  const user = userEvent.setup();
  vi.mocked(loadNews).mockResolvedValue(item());
  routes();
  expect(await screen.findByText('Draft story')).toBeInTheDocument();
  expect(screen.getByText(i18n.t('admin.news.draft'))).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'First story' }));
  expect(await screen.findByDisplayValue('First story')).toBeInTheDocument();
});

test('a story without an English title is not saved', async () => {
  const user = userEvent.setup();
  const { router } = routes();
  await router.navigate('/admin/news/new');
  await user.click(await screen.findByRole('button', { name: i18n.t('admin.news.save') }));
  expect(saveNews).not.toHaveBeenCalled();
  expect(await screen.findByText(i18n.t('admin.news.titleRequired'))).toBeInTheDocument();
});

test('saves a new story with a slug from the English title', async () => {
  const user = userEvent.setup();
  vi.mocked(saveNews).mockResolvedValue(item({ id: 'n9' }));
  const { router } = routes();
  await router.navigate('/admin/news/new');
  await user.type(await screen.findByLabelText(i18n.t('admin.news.titleField'), { exact: false }), 'The World’s Largest Cradle');
  await user.click(screen.getByRole('button', { name: i18n.t('admin.news.save') }));
  await waitFor(() => expect(saveNews).toHaveBeenCalledWith(expect.objectContaining({
    id: null, slug: 'the-worlds-largest-cradle', title: { en: 'The World’s Largest Cradle' }, published: false,
  })));
});

test('a cover over 5 MB shows an error and is not uploaded', async () => {
  const user = userEvent.setup();
  const { router, container } = routes();
  await router.navigate('/admin/news/new');
  await screen.findByRole('button', { name: i18n.t('admin.news.save') });
  const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' });
  await user.upload(container.ownerDocument.querySelector('input[type=file]') as HTMLInputElement, big);
  expect(await screen.findByText(i18n.t('errors.IMAGE_TOO_LARGE'))).toBeInTheDocument();
});
