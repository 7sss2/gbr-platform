jest.mock('../lib/supabase', () => ({ supabase: {} }));
const mockFetchRecords = jest.fn();
jest.mock('../lib/records', () => ({
  ...jest.requireActual('../lib/records'),
  fetchRecords: (...a: unknown[]) => mockFetchRecords(...a),
  fetchRegistryStats: () => Promise.resolve({ records: 373, countries: 45, categories: 10 }),
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ session: null, loading: false }) }));
const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { fireEvent, render, screen } from '@testing-library/react-native';
import HomeScreen from '../app/(tabs)/index';
import i18n from '../lib/i18n';

const record = (n: number) => ({
  record_id: `IRWR-${String(n).padStart(5, '0')}`,
  public_title: { en: `Record number ${n}` },
  holder_name: `Holder ${n}`,
  country_code: 'KZ',
  category_name: { en: 'Cooking' },
  date_text: '2024',
  photo_path: null,
});

beforeEach(async () => {
  mockFetchRecords.mockReset();
  mockPush.mockReset();
  await i18n.changeLanguage('en');
});

test('latest records stop at six cards under the hero, then a button opens the whole registry', async () => {
  mockFetchRecords.mockResolvedValue(Array.from({ length: 20 }, (_, i) => record(i + 1)));
  await render(<HomeScreen />);
  expect(await screen.findByText('Record number 1')).toBeTruthy(); // the hero
  for (let n = 2; n <= 7; n++) expect(screen.getByText(`Record number ${n}`)).toBeTruthy();
  expect(screen.queryByText('Record number 8')).toBeNull();
  await fireEvent.press(screen.getByText(i18n.t('home.allRecords')));
  expect(mockPush).toHaveBeenCalledWith('/records');
});

test('asks the server for the hero and six rows only', async () => {
  mockFetchRecords.mockResolvedValue([record(1)]);
  await render(<HomeScreen />);
  await screen.findByText('Record number 1');
  expect(mockFetchRecords).toHaveBeenCalledWith(7);
});

test('the «Set a record?» block comes after all six latest records', async () => {
  mockFetchRecords.mockResolvedValue(Array.from({ length: 7 }, (_, i) => record(i + 1)));
  await render(<HomeScreen />);
  await screen.findByText('Record number 7');
  const order = JSON.stringify(screen.toJSON());
  const cta = order.indexOf(i18n.t('home.ctaTitle'));
  expect(cta).toBeGreaterThan(order.indexOf('Record number 7'));
  expect(cta).toBeLessThan(order.indexOf(i18n.t('home.allRecords')));
});

test('home links to «How it works» but not to the rules, whose official text is not published yet', async () => {
  mockFetchRecords.mockResolvedValue([record(1)]);
  await render(<HomeScreen />);
  await screen.findByText('Record number 1');
  expect(screen.getByText(i18n.t('home.howItWorks'))).toBeTruthy();
  expect(screen.queryByText(i18n.t('home.rules'))).toBeNull();
});
