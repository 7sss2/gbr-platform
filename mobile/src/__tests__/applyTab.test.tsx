const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { fireEvent, render, screen } from '@testing-library/react-native';
import ApplyScreen from '../app/(tabs)/verify';
import i18n from '../lib/i18n';

beforeEach(() => {
  void i18n.changeLanguage('en');
  mockPush.mockClear();
});

test('the apply tab has only the application button: no search, no QR scanner', async () => {
  await render(<ApplyScreen />);
  expect(screen.getByText('Submit your record')).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(screen.queryByPlaceholderText('GBR-WR-2026-KZ-000001')).toBeNull();
  expect(screen.queryByText(/QR/)).toBeNull();
});

test('the button opens the record application form', async () => {
  await render(<ApplyScreen />);
  fireEvent.press(screen.getByRole('button', { name: 'Submit a record' }));
  expect(mockPush).toHaveBeenCalledWith('/request/new');
});
