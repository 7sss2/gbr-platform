import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import i18n from '../lib/i18n';
import ProfileScreen from '../app/profile';

const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../lib/session', () => ({ useSession: () => ({ session: { user: { id: 'u1' } }, loading: false }) }));

let mockName: string | null = null;
const mockSave = jest.fn(async () => undefined);
jest.mock('../lib/account', () => ({
  loadProfile: async () => ({ full_name: mockName, country_code: null, phone: null }),
  saveProfile: (...a: unknown[]) => mockSave(...(a as [])),
  deleteAccount: jest.fn(),
  signOut: jest.fn(),
}));
jest.mock('../lib/consent', () => ({
  getConsentStatus: async () => ({ publicRegistry: true, currentVersion: 'v1' }),
  giveConsent: jest.fn(),
  withdrawConsent: jest.fn(),
}));
jest.mock('../lib/supabase', () => ({ supabase: { from: () => ({ select: async () => ({ data: [] }) }) } }));

beforeEach(async () => {
  mockReplace.mockReset();
  mockSave.mockClear();
  mockParams = {};
  mockName = 'Ana Lee';
  await i18n.changeLanguage('en');
});

test('on the way to the application, saving the name goes straight to the form', async () => {
  mockParams = { returnTo: '/request/new' };
  await render(<ProfileScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('profile.saveContinue')));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/request/new'));
  expect(mockSave).toHaveBeenCalled();
});

test('without a name there is no moving on, even on the way to the form', async () => {
  mockParams = { returnTo: '/request/new' };
  mockName = '  ';
  await render(<ProfileScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('profile.saveContinue')));
  expect(await screen.findByText(i18n.t('profile.nameRequired'))).toBeTruthy();
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
});

test('an ordinary profile edit stays on the screen', async () => {
  await render(<ProfileScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('common.save')));
  await waitFor(() => expect(mockSave).toHaveBeenCalled());
  expect(mockReplace).not.toHaveBeenCalled();
});

test('a returnTo that is not a local path is ignored', async () => {
  mockParams = { returnTo: '//evil.example' };
  await render(<ProfileScreen />);
  await fireEvent.press(await screen.findByText(i18n.t('common.save')));
  await waitFor(() => expect(mockSave).toHaveBeenCalled());
  expect(mockReplace).not.toHaveBeenCalled();
});
