jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../Icon', () => ({ Icon: () => null }));
import { act, render, screen } from '@testing-library/react-native';
import i18n from '../../lib/i18n';
import type { PublicRecord } from '../../lib/records';
import { RecordRow } from '../RecordRow';

const rec = (over: Partial<PublicRecord> = {}): PublicRecord => ({
  id: 'r1', record_id: 'GBR-WR-2026-KZ-000001', public_title: { en: 'Title' }, public_summary: {}, holder_name: 'Aigerim A',
  country_code: 'KZ', category_slug: null, category_name: null, record_date: null, location: null, result: '10 times',
  status: 'active', status_changed_at: null, registered_at: null, certificate_number: null, ...over,
} as PublicRecord);

beforeEach(() => act(() => i18n.changeLanguage('en')));

test('shows the holder name when it is public', async () => {
  await render(<RecordRow r={rec()} />);
  expect(screen.getByText('Aigerim A · 10 times')).toBeTruthy();
});

test('shows "name hidden" when the holder withheld registry consent', async () => {
  await render(<RecordRow r={rec({ holder_name: null })} />);
  expect(screen.getByText("Name hidden at the holder's request · 10 times")).toBeTruthy();
  await act(() => i18n.changeLanguage('ru'));
  expect(screen.getByText('Имя скрыто по просьбе владельца · 10 times')).toBeTruthy();
});

test('a record without a result shows no dangling separator', async () => {
  await render(<RecordRow r={rec({ result: null })} />);
  expect(screen.getByText('Aigerim A')).toBeTruthy();
});

test('the record title follows a language switch', async () => {
  await render(<RecordRow r={rec({ public_title: { en: 'Longest horns', ru: 'Самые длинные рога' } })} />);
  expect(screen.getByText('Longest horns')).toBeTruthy();
  await act(() => i18n.changeLanguage('ru'));
  expect(screen.getByText('Самые длинные рога')).toBeTruthy();
});
