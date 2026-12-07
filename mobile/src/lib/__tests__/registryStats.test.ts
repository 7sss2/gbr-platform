const mockCountries = jest.fn();
const mockPage = jest.fn();
jest.mock('../supabase', () => {
  const rows = () => {
    const chain = { order: () => chain, range: (from: number, to: number) => mockPage(from, to) };
    return chain;
  };
  return {
    supabase: {
      from: (table: string) => ({
        select: () => (table === 'countries' ? { not: mockCountries } : rows()),
      }),
    },
  };
});

import { fetchRecords, fetchRegistryStats } from '../records';

/** The server: returns the requested slice, but never more than its row cap. */
const serve = (total: number, cap = 1000) => async (from: number, to: number) => ({
  data: Array.from({ length: Math.max(0, Math.min(to + 1, total, from + cap) - from) }, (_, i) => ({ record_id: `R${from + i}`, category_slug: (from + i) % 2 ? 'a' : 'b' })),
  error: null,
});

beforeEach(() => {
  mockPage.mockReset();
  mockCountries.mockReset();
  mockCountries.mockResolvedValue({ count: 102, error: null });
});

test('counts the region\'s countries, not only those that already have a record', async () => {
  mockPage.mockImplementation(serve(3));
  await expect(fetchRegistryStats()).resolves.toEqual({ records: 3, countries: 102, categories: 2 });
  expect(mockCountries).toHaveBeenCalledWith('region', 'is', null);
});

test('a failed countries query surfaces instead of showing zero', async () => {
  mockPage.mockImplementation(serve(0));
  mockCountries.mockResolvedValue({ count: null, error: new Error('down') });
  await expect(fetchRegistryStats()).rejects.toThrow('down');
});

test('counts every record past the server row cap', async () => {
  mockPage.mockImplementation(serve(2500));
  await expect(fetchRegistryStats()).resolves.toMatchObject({ records: 2500 });
});

test('the registry loads every record past the server row cap, each once', async () => {
  mockPage.mockImplementation(serve(2500));
  const rows = await fetchRecords();
  expect(new Set(rows.map((r) => r.record_id)).size).toBe(2500);
});

test('an exact multiple of the page size loses nothing', async () => {
  mockPage.mockImplementation(serve(2000));
  await expect(fetchRecords()).resolves.toHaveLength(2000);
});

test('a server capped below the page size still gives every record', async () => {
  mockPage.mockImplementation(serve(1200, 500));
  await expect(fetchRecords()).resolves.toHaveLength(1200);
});

test('a page that fails surfaces instead of showing a shorter registry', async () => {
  mockPage.mockImplementation(async (from: number) => (from === 0 ? serve(2500)(0, 999) : { data: null, error: new Error('down') }));
  await expect(fetchRecords()).rejects.toThrow('down');
});
