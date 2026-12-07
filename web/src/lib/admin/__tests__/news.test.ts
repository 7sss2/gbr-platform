import { checkImage, MAX_IMAGE_BYTES } from '../images';
import { saveNews, slugify, toNewsItem, uploadNewsCover } from '../news';

const mockSingle = vi.fn();
vi.mock('../../supabase', () => ({
  supabase: {
    storage: { from: vi.fn() },
    from: () => ({ insert: () => ({ select: () => ({ single: mockSingle }) }) }),
  },
}));
const mockCall = vi.fn();
vi.mock('../../functions', () => ({ callFunction: (...a: unknown[]) => mockCall(...a) }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

const file = (bytes: number, type = 'image/png') => new File([new Uint8Array(bytes)], 'a.png', { type });

test('slugify turns a title into a url slug', () => {
  expect(slugify('The World’s Largest Cradle')).toBe('the-worlds-largest-cradle');
  expect(slugify('  Café -- Ünïcode!  ')).toBe('cafe-unicode');
  expect(slugify('Только по-русски')).toBe('news');
  expect(slugify('a'.repeat(300)).length).toBe(120);
});

test('an image over 5 MB or of another type is refused before the upload', async () => {
  expect(checkImage(file(MAX_IMAGE_BYTES + 1))).toBe('IMAGE_TOO_LARGE');
  expect(checkImage(file(10, 'application/pdf'))).toBe('IMAGE_TYPE');
  expect(checkImage(file(MAX_IMAGE_BYTES))).toBeNull();
  await expect(uploadNewsCover(file(MAX_IMAGE_BYTES + 1))).rejects.toThrow('IMAGE_TOO_LARGE');
});

test('toNewsItem keeps only the news languages', () => {
  const n = toNewsItem({
    id: 'n1', slug: 's', title: { en: 'A', ru: 'Б', fr: 'C', de: 'x' }, body: { en: '# Hi' }, cover_path: null,
    published_at: '2026-11-01', published: true, created_at: '', updated_at: 't1',
  });
  expect(n.title).toEqual({ en: 'A', ru: 'Б', fr: 'C' });
  expect(n.body).toEqual({ en: '# Hi' });
  expect(n.updatedAt).toBe('t1');
});

test('a saved story asks for a site rebuild; a failed save does not', async () => {
  const row = { id: 'n1', slug: 's', title: { en: 'A' }, body: {}, cover_path: null, published_at: '2026-11-01', published: true, created_at: '', updated_at: 't1' };
  const input = { id: null, slug: 's', title: { en: 'A' }, body: {}, coverPath: null, publishedAt: '2026-11-01', published: true, expected: null };
  mockCall.mockReset();
  mockCall.mockResolvedValue({});
  mockSingle.mockResolvedValueOnce({ data: row, error: null });
  await saveNews(input);
  expect(mockCall).toHaveBeenCalledWith('site-rebuild', { body: {} });
  mockCall.mockClear();
  mockSingle.mockResolvedValueOnce({ data: null, error: new Error('boom') });
  await expect(saveNews(input)).rejects.toThrow('boom');
  expect(mockCall).not.toHaveBeenCalled();
});
