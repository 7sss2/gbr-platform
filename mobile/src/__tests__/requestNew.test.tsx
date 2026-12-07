import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import i18n from '../lib/i18n';
import RequestNewScreen from '../app/request/new';
import CabinetScreen from '../app/(tabs)/cabinet';
import { AuthForm } from '../components/AuthForm';
import { safeReturnTo } from '../lib/returnTo';

const mockReplace = jest.fn();
const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  Link: ({ children }: { children: unknown }) => require('react').createElement(require('react-native').Text, null, children),
  useRouter: () => ({ replace: mockReplace, push: mockPush, back: jest.fn(), canGoBack: () => true }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (cb: () => void) => require('react').useEffect(cb, []),
}));

let mockSession: unknown = null;
jest.mock('../lib/session', () => ({ useSession: () => ({ session: mockSession, loading: false }) }));

const mockSubmit = jest.fn();
const mockList = jest.fn();
jest.mock('../lib/requests', () => ({
  submitRequest: (...a: unknown[]) => mockSubmit(...a),
  listMyRequests: (...a: unknown[]) => mockList(...a),
  REQUEST_ERROR_OVERRIDES: { RATE_LIMITED: 'requests.rateLimited' },
}));
jest.mock('../lib/notifications', () => ({ unreadNotificationCount: async () => 0 }));

const mockSignIn = jest.fn();
jest.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { full_name: 'Ada Lovelace King', phone: '+7 700 111 22 33' } }) }) }) }),
    auth: { signInWithPassword: (...a: unknown[]) => mockSignIn(...a), signUp: jest.fn() },
  },
}));

const session = { user: { id: 'u1', email: 'ada@example.com' } };
const LONG = 'I balanced forty bricks on my head for ten minutes.';

beforeEach(async () => {
  [mockReplace, mockPush, mockSubmit, mockList, mockSignIn].forEach((m) => m.mockReset());
  mockParams = {};
  mockSession = session;
  await i18n.changeLanguage('en');
});

test('prefills names, phone and e-mail from the profile and session', async () => {
  await render(<RequestNewScreen />);
  await waitFor(() => expect(screen.getByDisplayValue('Ada')).toBeTruthy());
  expect(screen.getByDisplayValue('Lovelace King')).toBeTruthy();
  expect(screen.getByDisplayValue('+7 700 111 22 33')).toBeTruthy();
  expect(screen.getByDisplayValue('ada@example.com')).toBeTruthy();
});

test('an empty description shows the field error and does not submit', async () => {
  await render(<RequestNewScreen />);
  await waitFor(() => screen.getByDisplayValue('Ada'));
  await fireEvent.changeText(screen.getByLabelText('Age'), '30');
  await fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(i18n.t('requests.required'))).toBeTruthy();
  expect(mockSubmit).not.toHaveBeenCalled();
});

test('no guardian block for an adult', async () => {
  await render(<RequestNewScreen />);
  await fireEvent.changeText(screen.getByLabelText('Age'), '18');
  expect(screen.queryByLabelText(i18n.t('requests.guardianName'))).toBeNull();
});

test('a child under 14: the guardian submits on their behalf', async () => {
  await render(<RequestNewScreen />);
  await fireEvent.changeText(screen.getByLabelText('Age'), '9');
  expect(screen.getByText(i18n.t('requests.guardianLeadChild'))).toBeTruthy();
  expect(screen.getByText(i18n.t('requests.guardianConsentChild'))).toBeTruthy();
});

test('a minor of 14-17 cannot submit without the guardian, then can', async () => {
  mockSubmit.mockResolvedValue({ id: 'r1' });
  await render(<RequestNewScreen />);
  await waitFor(() => screen.getByDisplayValue('Ada'));
  await fireEvent.changeText(screen.getByLabelText('Age'), '15');
  await fireEvent.changeText(screen.getByLabelText('Describe your record'), LONG);
  expect(screen.getByText(i18n.t('requests.guardianLeadTeen'))).toBeTruthy();
  await fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText(i18n.t('requests.guardianConsentRequired'))).toBeTruthy();
  expect(mockSubmit).not.toHaveBeenCalled();

  await fireEvent.changeText(screen.getByLabelText(i18n.t('requests.guardianName')), 'Dana Lovelace');
  await fireEvent.changeText(screen.getByLabelText(i18n.t('requests.guardianPhone')), '+7 701 111 11 11');
  await fireEvent.press(screen.getByText(i18n.t('requests.guardianConsentTeen')));
  await fireEvent.press(screen.getByText('Send'));
  await waitFor(() => expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({
    age: '15', guardianName: 'Dana Lovelace', guardianPhone: '+7 701 111 11 11', guardianConsent: true,
  })));
});

test('shows a live description counter', async () => {
  await render(<RequestNewScreen />);
  expect(screen.getByText('0 / 2000')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Describe your record'), 'hello');
  expect(screen.getByText('5 / 2000')).toBeTruthy();
});

test('success replaces the screen with the sent page', async () => {
  mockSubmit.mockResolvedValue({ id: 'r1' });
  await render(<RequestNewScreen />);
  await waitFor(() => screen.getByDisplayValue('Ada'));
  await fireEvent.changeText(screen.getByLabelText('Age'), '30');
  await fireEvent.changeText(screen.getByLabelText('Describe your record'), LONG);
  await fireEvent.press(screen.getByText('Send'));
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/request/sent'));
  expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ firstName: 'Ada', age: '30', description: LONG }));
});

test('RATE_LIMITED shows the daily-limit copy', async () => {
  mockSubmit.mockRejectedValue({ message: 'RATE_LIMITED' });
  await render(<RequestNewScreen />);
  await waitFor(() => screen.getByDisplayValue('Ada'));
  await fireEvent.changeText(screen.getByLabelText('Age'), '30');
  await fireEvent.changeText(screen.getByLabelText('Describe your record'), LONG);
  await fireEvent.press(screen.getByText('Send'));
  expect(await screen.findByText('Too many requests in one day. Please try again tomorrow.')).toBeTruthy();
  expect(mockReplace).not.toHaveBeenCalled();
});

test('signed out: redirects to sign-in with returnTo', async () => {
  mockSession = null;
  await render(<RequestNewScreen />);
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/auth/sign-in', params: { returnTo: '/request/new' } }));
});

test('safeReturnTo accepts only local paths', () => {
  expect(safeReturnTo('/request/new')).toBe('/request/new');
  expect(safeReturnTo('//evil.com')).toBe('/');
  expect(safeReturnTo('https://evil.com')).toBe('/');
  expect(safeReturnTo(undefined)).toBe('/');
  expect(safeReturnTo(['/a', '/b'])).toBe('/');
});

async function signIn() {
  mockSignIn.mockResolvedValue({ error: null });
  await render(<AuthForm mode="sign-in" />);
  const [email, password] = screen.getAllByDisplayValue('');
  await fireEvent.changeText(email, 'a@b.c');
  await fireEvent.changeText(password, 'secret12');
  await fireEvent.press(screen.getAllByText('Sign in').slice(-1)[0]);
  await waitFor(() => expect(mockReplace).toHaveBeenCalled());
}

test('sign-in explains itself to someone who came to apply', async () => {
  mockParams = { returnTo: '/request/new' };
  await render(<AuthForm mode="sign-in" />);
  expect(screen.getByText(i18n.t('auth.signInLeadApply'))).toBeTruthy();
  expect(screen.queryByText(i18n.t('auth.signInLead'))).toBeNull();
});

test('sign-in without a destination keeps the usual text', async () => {
  await render(<AuthForm mode="sign-in" />);
  expect(screen.getByText(i18n.t('auth.signInLead'))).toBeTruthy();
});

test('sign-in honours a safe returnTo', async () => {
  mockParams = { returnTo: '/request/new' };
  await signIn();
  expect(mockReplace).toHaveBeenCalledWith('/request/new');
});

test('sign-in with returnTo=//evil.com goes home', async () => {
  mockParams = { returnTo: '//evil.com' };
  await signIn();
  expect(mockReplace).toHaveBeenCalledWith('/');
});

test('cabinet lists requests newest first with applicant status labels and offers Submit a record', async () => {
  const row = (id: string, status: string, created_at: string) => ({ id, status, created_at, description: `desc ${id}` });
  mockList.mockResolvedValue([
    row('b', 'accepted', '2026-10-20T10:00:00Z'),
    row('a', 'unseen', '2026-10-19T10:00:00Z'),
    row('c', 'rejected', '2026-10-18T10:00:00Z'),
    row('d', 'in_review', '2026-10-17T10:00:00Z'),
  ]);
  await render(<CabinetScreen />);
  const accepted = await screen.findByText('Accepted — we will contact you');
  const unseen = screen.getByText('Not viewed yet');
  expect(screen.getByText('Declined')).toBeTruthy();
  expect(screen.getByText('Under review')).toBeTruthy();
  const all = screen.root ? JSON.stringify(screen.toJSON()) : '';
  expect(all.indexOf('Accepted — we')).toBeLessThan(all.indexOf('Not viewed yet'));
  expect(accepted).toBeTruthy(); expect(unseen).toBeTruthy();
  await fireEvent.press(screen.getByText('Submit a record'));
  expect(mockPush).toHaveBeenCalledWith('/request/new');
});
