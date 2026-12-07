import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import i18n from '../../lib/i18n';
import { WORDMARK } from '../wordmarkPaths';
import { AuthForm } from '../AuthForm';

const mockSignUp = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { auth: { signUp: (...a: unknown[]) => mockSignUp(...a), signInWithPassword: jest.fn() } } }));
jest.mock('expo-linking', () => ({ createURL: (path: string) => `gbr://${path.replace(/^\//, '')}` }));
jest.mock('expo-router', () => ({ Link: ({ children }: { children: unknown }) => require('react').createElement(require('react-native').Text, null, children), useRouter: () => ({ replace: jest.fn(), back: jest.fn() }), useLocalSearchParams: () => ({}) }));

beforeEach(async () => { mockSignUp.mockReset(); await i18n.changeLanguage('en'); });

test('sign-up has no name field and sends no full_name', async () => {
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null });
  await render(<AuthForm mode="sign-up" />);
  expect(screen.queryByText('Full name')).toBeNull();
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email, ' a@b.c ');
  await fireEvent.changeText(password, 'secret12');
  await fireEvent.press(screen.getByText('Create account'));
  await waitFor(() => expect(mockSignUp).toHaveBeenCalled());
  const arg = mockSignUp.mock.calls[0][0];
  expect(arg.email).toBe('a@b.c');
  expect(arg.options.data).toEqual({ locale: 'en' });
  expect(arg.options.data).not.toHaveProperty('full_name');
});

test('sign-up sends the confirmation link back into the app, not to the portal', async () => {
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null });
  await render(<AuthForm mode="sign-up" />);
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email, 'a@b.c');
  await fireEvent.changeText(password, 'secret12');
  await fireEvent.press(screen.getByText('Create account'));
  await waitFor(() => expect(mockSignUp).toHaveBeenCalled());
  expect(mockSignUp.mock.calls[0][0].options.emailRedirectTo).toMatch(/auth\/confirmed$/);
});

test('auth screens show the GBR wordmark, centred', async () => {
  await render(<AuthForm mode="sign-in" />);
  const style = require('react-native').StyleSheet.flatten(screen.getByLabelText('Global Best of Records').props.style);
  expect(style.aspectRatio).toBeCloseTo(WORDMARK.width / WORDMARK.height);
  expect(style.alignSelf).toBe('center');
});

async function submitSignUp() {
  await render(<AuthForm mode="sign-up" />);
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email, 'a@b.c');
  await fireEvent.changeText(password, 'secret12');
  await fireEvent.press(screen.getByText('Create account'));
}

test('after a successful sign-up the form is replaced, so it cannot be sent twice', async () => {
  mockSignUp.mockResolvedValue({ data: { session: null }, error: null });
  await submitSignUp();
  expect(await screen.findByText('We sent you a confirmation e-mail. Confirm it, then sign in.')).toBeTruthy();
  expect(screen.queryByText('Create account')).toBeNull();
});

test('the e-mail rate limit says the letter is already on its way, not an unknown error', async () => {
  mockSignUp.mockResolvedValue({ data: {}, error: new Error('For security purposes, you can only request this after 37 seconds.') });
  await submitSignUp();
  expect(await screen.findByText("We've already sent you an e-mail. Check your inbox and Spam, or try again in a minute.")).toBeTruthy();
});

test('an address the server cannot parse says to check the e-mail, not an unknown error', async () => {
  mockSignUp.mockResolvedValue({ data: {}, error: new Error('Unable to validate email address: invalid format') });
  await submitSignUp();
  expect(await screen.findByText('Check the e-mail address.')).toBeTruthy();
});
