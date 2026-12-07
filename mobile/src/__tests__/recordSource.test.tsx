import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, Linking } from 'react-native';
import i18n from '../lib/i18n';
import RecordScreen from '../app/record/[recordId]';

let mockRecordId = 'IRWR-00042';
let mockLocation = 'Almaty';
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ recordId: mockRecordId }),
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

const record = (recordId: string) => ({
  record_id: recordId, public_title: { en: 'Longest plank' }, result: '9 hours', holder_name: 'Ann Lee',
  country_code: 'KZ', category_name: { en: 'Sport' }, record_date: '2020-01-01', location: mockLocation,
  registered_at: '2020-01-02T00:00:00Z', status: 'active', status_changed_at: null, certificate_number: 'C-1',
});
jest.mock('../lib/records', () => {
  const actual = jest.requireActual('../lib/records');
  return { ...actual, fetchRecord: async (id: string) => record(id), fetchCountry: async () => ({ en: 'Kazakhstan', ru: 'Казахстан' }) };
});

beforeEach(async () => { await i18n.changeLanguage('en'); });

test('an IRWR record names its source', async () => {
  mockRecordId = 'IRWR-00042';
  await render(<RecordScreen />);
  expect(await screen.findByText(i18n.t('record.sourceIrwr'))).toBeTruthy();
});

test('a GBR record has no source note', async () => {
  mockRecordId = 'GBR-WR-2026-KZ-000001';
  await render(<RecordScreen />);
  await screen.findByText('Longest plank');
  expect(screen.queryByText(i18n.t('record.sourceIrwr'))).toBeNull();
});

test('report first shows where to write, then opens a mail to the operator about this record', async () => {
  mockRecordId = 'IRWR-00042';
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<RecordScreen />);
  await fireEvent.press(await screen.findByRole('button', { name: i18n.t('record.reportData') }));
  expect(open).not.toHaveBeenCalled();
  const [title, message, buttons] = alert.mock.calls[0];
  expect(title).toBe(i18n.t('record.reportData'));
  expect(message).toContain('globalbestofrecords@gmail.com'); // readable even when Mail has no account
  const write = (buttons as { text: string; onPress?: () => void }[]).find((b) => b.text === i18n.t('record.reportWrite'));
  write?.onPress?.();
  expect(open).toHaveBeenCalledWith(expect.stringContaining('mailto:globalbestofrecords@gmail.com'));
  expect(decodeURIComponent(open.mock.calls[0][0])).toContain('IRWR-00042');
});

test('the app never offers the certificate PDF: GBR hands certificates out itself', async () => {
  mockRecordId = 'IRWR-00042';
  await render(<RecordScreen />);
  await screen.findByText('Longest plank');
  expect(screen.queryByText(/download|скачать/i)).toBeNull();
  expect(screen.getByText(i18n.t('record.certText'))).toBeTruthy();
  expect(screen.queryByText(/QR/)).toBeNull();
});

test('an IRWR record shows no registration date: it would be the day of our import, not of the record', async () => {
  mockRecordId = 'IRWR-00042';
  await render(<RecordScreen />);
  await screen.findByText('Longest plank');
  expect(screen.queryByText(i18n.t('record.registered'))).toBeNull();
});

test('a GBR record keeps its registration date', async () => {
  mockRecordId = 'GBR-WR-2026-KZ-000001';
  await render(<RecordScreen />);
  expect(await screen.findByText(i18n.t('record.registered'))).toBeTruthy();
});

test('a place that is just the country reads in the app language', async () => {
  await i18n.changeLanguage('ru');
  mockRecordId = 'IRWR-00042';
  mockLocation = 'Kazakhstan';
  await render(<RecordScreen />);
  expect(await screen.findAllByText('Казахстан')).toHaveLength(1);
  expect(screen.queryByText('Kazakhstan')).toBeNull();
  expect(screen.getByText(/Ann Lee · Казахстан/)).toBeTruthy();
  mockLocation = 'Almaty';
});
