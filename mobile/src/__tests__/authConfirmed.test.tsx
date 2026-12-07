import { act, render, screen } from '@testing-library/react-native';
import i18n from '../lib/i18n';
import ConfirmedScreen from '../app/auth/confirmed';

const mockExchange = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('../lib/supabase', () => ({ supabase: { auth: { exchangeCodeForSession: (...a: unknown[]) => mockExchange(...a) } } }));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }), useLocalSearchParams: () => mockParams }));

beforeEach(async () => {
  mockExchange.mockReset();
  mockReplace.mockReset();
  await i18n.changeLanguage('en');
});

test('signs the user in with the code from the link and opens the cabinet', async () => {
  mockParams = { code: 'abc' };
  mockExchange.mockResolvedValue({ error: null });
  await render(<ConfirmedScreen />);
  expect(mockExchange).toHaveBeenCalledWith('abc');
  expect(mockReplace).toHaveBeenCalledWith('/(tabs)/cabinet');
});

test('opened on another device: the e-mail is confirmed, asks to sign in', async () => {
  mockParams = { code: 'abc' };
  mockExchange.mockResolvedValue({ error: new Error('code verifier not found') });
  await render(<ConfirmedScreen />);
  expect(await screen.findByText('E-mail confirmed. Sign in with your e-mail and password.')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
});

test('a link GBR rejected shows that it expired', async () => {
  mockParams = { error: 'access_denied', error_description: 'Email link is invalid or has expired' };
  await render(<ConfirmedScreen />);
  expect(await screen.findByText('The confirmation link is invalid or has expired. Sign up again to get a new one.')).toBeTruthy();
  expect(mockExchange).not.toHaveBeenCalled();
});

test('if signing in from the link never answers, it stops waiting and asks to sign in', async () => {
  jest.useFakeTimers();
  try {
    mockParams = { code: 'abc' };
    mockExchange.mockReturnValue(new Promise(() => {}));
    await render(<ConfirmedScreen />);
    await act(async () => { jest.advanceTimersByTime(5000); });
    expect(screen.getByText('E-mail confirmed. Sign in with your e-mail and password.')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});
