import { render, screen } from '@testing-library/react-native';
import i18n from '../lib/i18n';
import NotificationsScreen from '../app/notifications';

const mockReplace = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useFocusEffect: (cb: () => void) => { require('react').useEffect(cb, [cb]); },
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = require('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
let mockSession: unknown = null;
let mockLoading = false;
jest.mock('../lib/session', () => ({ useSession: () => ({ session: mockSession, loading: mockLoading }) }));
jest.mock('../lib/staff/roles', () => ({ useStaffKind: () => ({ kind: null }) }));
jest.mock('../lib/notifications', () => ({
  loadNotifications: async () => [],
  markNotificationsRead: async () => undefined,
  notificationTarget: () => null,
  notificationText: () => '',
}));

beforeEach(async () => {
  mockReplace.mockReset();
  mockSession = null;
  mockLoading = false;
  await i18n.changeLanguage('en');
});

test('signed out, the screen sends you to sign in and back here, instead of spinning forever', async () => {
  await render(<NotificationsScreen />);
  expect(mockReplace).toHaveBeenCalledWith({ pathname: '/auth/sign-in', params: { returnTo: '/notifications' } });
});

test('while the session is still being read, nothing redirects', async () => {
  mockLoading = true;
  await render(<NotificationsScreen />);
  expect(mockReplace).not.toHaveBeenCalled();
});

test('signed in with no notifications, the empty note shows', async () => {
  mockSession = { user: { id: 'u1' } };
  await render(<NotificationsScreen />);
  expect(await screen.findByText(i18n.t('notifications.empty'))).toBeTruthy();
});
