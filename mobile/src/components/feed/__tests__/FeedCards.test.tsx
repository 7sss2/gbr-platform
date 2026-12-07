jest.mock('../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
import { act, render, screen } from '@testing-library/react-native';
import i18n from '../../../lib/i18n';
import type { PublicRecord } from '../../../lib/records';
import { FeedHero, FeedRow } from '../FeedCards';

const rec = {
  id: 'r1', record_id: 'IRWR-00413', public_title: { en: 'Longest horns', ru: 'Самые длинные рога' }, public_summary: {},
  holder_name: 'Watusi', country_code: null, category_slug: 'econ', category_name: { en: 'Economy', ru: 'Экономика' },
  record_date: null, location: null, result: null, status: 'active', status_changed_at: null, registered_at: null,
  certificate_number: null, photo_path: null,
} as unknown as PublicRecord;

beforeEach(() => act(() => i18n.changeLanguage('en')));

test('the hero title follows a language switch', async () => {
  await render(<FeedHero r={rec} />);
  expect(screen.getByText('Longest horns')).toBeTruthy();
  await act(() => i18n.changeLanguage('ru'));
  expect(screen.getByText('Самые длинные рога')).toBeTruthy();
});

test('a feed row title and category follow a language switch', async () => {
  await render(<FeedRow r={rec} />);
  expect(screen.getByText('Economy')).toBeTruthy();
  await act(() => i18n.changeLanguage('ru'));
  expect(screen.getByText('Самые длинные рога')).toBeTruthy();
  expect(screen.getByText('Экономика')).toBeTruthy();
});
