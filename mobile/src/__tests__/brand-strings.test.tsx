jest.mock('../lib/supabase', () => ({ supabase: {} }));
const mockFeed: unknown[] = [];
jest.mock('../lib/records', () => ({
  ...jest.requireActual('../lib/records'),
  fetchRecords: () => Promise.resolve(mockFeed),
  fetchRegistryStats: () => Promise.resolve({ records: 373, countries: 41, categories: 3 }),
}));
jest.mock('../lib/session', () => ({ useSession: () => ({ session: null, loading: false }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { render, screen } from '@testing-library/react-native';
import fs from 'fs';
import path from 'path';
import HomeScreen from '../app/(tabs)/index';
import i18n from '../lib/i18n';
import { WORDMARK } from '../components/wordmarkPaths';

const record = (n: number, title: string) => ({
  record_id: `IRWR-0000${n}`,
  public_title: { en: title },
  holder_name: `Holder ${n}`,
  country_code: 'KZ',
  category_name: { en: 'Sport & Fitness' },
  date_text: '2024',
  photo_path: null,
});

beforeEach(() => {
  void i18n.changeLanguage('en');
  mockFeed.length = 0;
});

test('home shows the real logo, the owner tagline and no legacy brand text', async () => {
  await render(<HomeScreen />);
  expect(screen.getByLabelText('Global Best of Records')).toBeTruthy();
  expect(screen.getByText('The World Book of Records')).toBeTruthy();
  expect(screen.getByText('for Asia and Africa')).toBeTruthy();
  expect(screen.queryByText('GBR Records')).toBeNull();
  expect(screen.queryByText(/every record is a/i)).toBeNull();
  expect(screen.getByLabelText('Language')).toBeTruthy();
});

// The launcher shows the short name; the full one would be cut on home screens.
test('app.json uses the short launcher name and forces the light palette', () => {
  const raw = fs.readFileSync(path.join(__dirname, '../../app.json'), 'utf8');
  expect(raw).not.toContain('GBR Records');
  expect(JSON.parse(raw).expo.name).toBe('GBR');
  expect(JSON.parse(raw).expo.userInterfaceStyle).toBe('light');
});

const logoStyle = () => require('react-native').StyleSheet.flatten(screen.getByLabelText('Global Best of Records').props.style);

test('home shows the GBR wordmark, centred', async () => {
  await render(<HomeScreen />);
  expect(logoStyle().aspectRatio).toBeCloseTo(WORDMARK.width / WORDMARK.height);
  expect(logoStyle().alignSelf).toBe('center');
});

test('home is a feed of records: newest on top, the rest below, no search or QR', async () => {
  mockFeed.push(record(3, 'Newest record'), record(2, 'Older record'));
  await render(<HomeScreen />);
  expect(await screen.findByText('Newest record')).toBeTruthy();
  expect(screen.getByText('New record')).toBeTruthy();
  expect(screen.getByText('Older record')).toBeTruthy();
  expect(screen.getAllByText('Holder 2 · KZ · 2024')).toHaveLength(1);
  expect(screen.getByText('Submit a record')).toBeTruthy();
  expect(screen.queryByPlaceholderText('GBR-WR-2026-KZ-000001')).toBeNull();
  expect(screen.queryByText('Scan certificate QR')).toBeNull();
});

test('home shows registry totals with plural labels', async () => {
  await render(<HomeScreen />);
  expect(await screen.findByText('records')).toBeTruthy();
  expect(screen.getByText('countries of Asia and Africa')).toBeTruthy();
  expect(screen.getByText('categories')).toBeTruthy();
});
