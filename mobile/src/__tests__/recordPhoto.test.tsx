import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n from '../lib/i18n';
import RecordScreen from '../app/record/[recordId]';

let mockRecord: Record<string, unknown> = {};
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ recordId: 'IRWR-00002' }),
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('../lib/records', () => {
  const actual = jest.requireActual('../lib/records');
  return { ...actual, fetchRecord: async () => mockRecord, fetchCountry: async () => ({ en: 'Kenya', ru: 'Кения' }) };
});

const base = {
  record_id: 'IRWR-00002', public_title: { en: 'Fastest Marathon Time' }, result: null, holder_name: 'Paul Tergat',
  country_code: 'KE', category_name: { en: 'Sport' }, record_date: '2003-09-28', location: 'Kenya',
  registered_at: '2026-10-22T00:00:00Z', status: 'verified', status_changed_at: null, certificate_number: 'C-2',
};

beforeEach(async () => { await i18n.changeLanguage('en'); });

test('a record with a photo shows it, and a tap opens it full screen', async () => {
  mockRecord = { ...base, photo_path: 'IRWR-00002.jpg', public_summary: null };
  await render(<RecordScreen />);
  const photo = await screen.findByLabelText(i18n.t('record.photo', { title: 'Fastest Marathon Time' }));
  expect(photo).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: i18n.t('record.openPhoto') }));
  expect(await screen.findByRole('button', { name: i18n.t('record.closePhoto') })).toBeTruthy();
});

test('the full-screen photo has a labelled Close button that takes you back to the record', async () => {
  mockRecord = { ...base, photo_path: 'IRWR-00002.jpg', public_summary: null };
  await render(<RecordScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: i18n.t('record.openPhoto') }));
  const close = await screen.findByRole('button', { name: i18n.t('record.closePhoto') });
  expect(screen.getByText(i18n.t('record.close'))).toBeTruthy();
  await fireEvent.press(close);
  expect(screen.queryByRole('button', { name: i18n.t('record.closePhoto') })).toBeNull();
  expect(screen.getByText('Fastest Marathon Time')).toBeTruthy();
});

test('a record without a photo shows no photo and no stand-in picture', async () => {
  mockRecord = { ...base, photo_path: null, public_summary: null };
  await render(<RecordScreen />);
  await screen.findByText('Fastest Marathon Time');
  expect(screen.queryByLabelText(/Record photo/)).toBeNull();
  expect(screen.queryByRole('button', { name: i18n.t('record.openPhoto') })).toBeNull();
});

test('the record story is shown under «About the record»', async () => {
  mockRecord = { ...base, photo_path: null, public_summary: { en: 'Paul Tergat ran the 2003 Berlin Marathon.' } };
  await render(<RecordScreen />);
  expect(await screen.findByText(i18n.t('record.about'))).toBeTruthy();
  expect(screen.getByText('Paul Tergat ran the 2003 Berlin Marathon.')).toBeTruthy();
});

test('no story, no empty «About the record» block', async () => {
  mockRecord = { ...base, photo_path: null, public_summary: null };
  await render(<RecordScreen />);
  await screen.findByText('Fastest Marathon Time');
  expect(screen.queryByText(i18n.t('record.about'))).toBeNull();
});
