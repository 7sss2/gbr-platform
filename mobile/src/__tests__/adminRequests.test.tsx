import { fireEvent, render, screen, waitFor, act } from '@testing-library/react-native';
import { Linking } from 'react-native';
import i18n from '../lib/i18n';
import { RequestList } from '../components/staff/RequestList';
import RequestCardScreen from '../app/staff/request/[id]';
import TabsLayout from '../app/(tabs)/_layout';

const mockPush = jest.fn();
let mockTabsProps: { name: string; options: Record<string, unknown> }[] = [];
jest.mock('expo-router', () => {
  const React = require('react');
  const Tabs = ({ children }: { children: unknown }) => React.createElement(React.Fragment, null, children);
  Tabs.Screen = (p: { name: string; options: Record<string, unknown> }) => { mockTabsProps.push(p); return null; };
  return {
    Tabs,
    Stack: { Screen: () => null },
    useRouter: () => ({ push: mockPush }),
    useLocalSearchParams: () => ({ id: 'r1' }),
    useFocusEffect: (cb: () => void) => React.useEffect(cb, []),
  };
});
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: ({ children }: { children: unknown }) => children }));
jest.mock('../components/staff/MfaGate', () => ({ MfaGate: ({ children }: { children: unknown }) => children }));

let mockKind: unknown = { isAdmin: true };
jest.mock('../lib/staff/roles', () => ({ useStaffKind: () => ({ userId: 'u1', kind: mockKind, loading: false }) }));

const mockListAll = jest.fn();
const mockOpen = jest.fn();
const mockSet = jest.fn();
jest.mock('../lib/requests', () => ({
  listAllRequests: (...a: unknown[]) => mockListAll(...a),
  openRequest: (...a: unknown[]) => mockOpen(...a),
  setRequestStatus: (...a: unknown[]) => mockSet(...a),
}));

const row = (id: string, status: string, created_at: string, extra = {}) => ({
  id, status, created_at, first_name: `F${id}`, last_name: `L${id}`, age: 30, phone: '+7 700 111 22 33',
  email: `${id}@example.com`, description: `description ${id}`, staff_note: null, ...extra,
});

beforeEach(async () => {
  [mockPush, mockListAll, mockOpen, mockSet].forEach((m) => m.mockReset());
  mockTabsProps = [];
  mockKind = { isAdmin: true };
  await i18n.changeLanguage('en');
});

test('list shows unseen first, then newest first, with short admin labels', async () => {
  mockListAll.mockResolvedValue([
    row('new', 'accepted', '2026-10-20T10:00:00Z'),
    row('old', 'unseen', '2026-10-10T10:00:00Z'),
    row('mid', 'rejected', '2026-10-15T10:00:00Z'),
    row('fresh', 'unseen', '2026-10-19T10:00:00Z'),
  ]);
  await render(<RequestList />);
  await screen.findByText('Ffresh Lfresh');
  const json = JSON.stringify(screen.toJSON());
  const order = ['Ffresh', 'Fold', 'Fnew', 'Fmid'].map((n) => json.indexOf(n));
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(screen.getAllByText('Accepted').length).toBeGreaterThan(0);
  expect(screen.queryByText('Accepted — we will contact you')).toBeNull();
});

test('status chips filter the list and a row opens the card', async () => {
  mockListAll.mockResolvedValue([row('a', 'unseen', '2026-10-19T10:00:00Z'), row('b', 'rejected', '2026-10-18T10:00:00Z')]);
  await render(<RequestList />);
  await screen.findByText('Fa La');
  await fireEvent.press(screen.getAllByText('Declined')[0]);
  expect(screen.queryByText('Fa La')).toBeNull();
  expect(screen.getByText('Fb Lb')).toBeTruthy();
  await fireEvent.press(screen.getByText('Fb Lb'));
  expect(mockPush).toHaveBeenCalledWith('/staff/request/b');
});

test('tab badge shows the unseen count for an admin', async () => {
  mockListAll.mockResolvedValue([row('a', 'unseen', 'x'), row('b', 'unseen', 'y'), row('c', 'accepted', 'z')]);
  await render(<TabsLayout />);
  await waitFor(() => expect(mockTabsProps.filter((p) => p.name === 'work').pop()?.options.tabBarBadge).toBe(2));
});

test('a non-admin never gets the work tab', async () => {
  mockKind = null;
  await render(<TabsLayout />);
  expect(mockTabsProps.find((p) => p.name === 'work')?.options.href).toBeNull();
  expect(mockListAll).not.toHaveBeenCalled();
});

test('card opens the request once on mount and shows the fields with tel and mailto links', async () => {
  mockOpen.mockResolvedValue(row('r1', 'in_review', '2026-10-19T10:00:00Z', { staff_note: 'call back' }));
  mockListAll.mockResolvedValue([]);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<RequestCardScreen />);
  await screen.findByText('description r1');
  expect(mockOpen).toHaveBeenCalledTimes(1);
  expect(mockOpen).toHaveBeenCalledWith('r1');
  expect(screen.getByText('30')).toBeTruthy();
  expect(screen.getByDisplayValue('call back')).toBeTruthy();
  await fireEvent.press(screen.getByText('+7 700 111 22 33'));
  expect(open).toHaveBeenCalledWith('tel:+77001112233');
  await fireEvent.press(screen.getByText('r1@example.com'));
  expect(open).toHaveBeenCalledWith('mailto:r1@example.com');
});

test('status buttons call setRequestStatus with the note, current status is disabled, badge refreshes', async () => {
  mockOpen.mockResolvedValue(row('r1', 'in_review', '2026-10-19T10:00:00Z'));
  mockSet.mockResolvedValue(row('r1', 'accepted', '2026-10-19T10:00:00Z', { staff_note: 'ok' }));
  mockListAll.mockResolvedValue([]);
  await render(<RequestCardScreen />);
  await screen.findByText('description r1');
  const current = screen.getAllByRole('button').find((b) => b.props.accessibilityState?.disabled || b.props.disabled);
  expect(current).toBeTruthy();
  await act(async () => { await fireEvent.press(screen.getAllByText('Under review')[1]); });
  expect(mockSet).not.toHaveBeenCalled();
  await fireEvent.changeText(screen.getByDisplayValue(''), 'ok');
  mockListAll.mockClear();
  await fireEvent.press(screen.getByText('Accepted'));
  await waitFor(() => expect(mockSet).toHaveBeenCalledWith('r1', 'accepted', 'ok'));
  await waitFor(() => expect(mockListAll).toHaveBeenCalled());
});

test('an untouched note is not sent (the server keeps it); the saved note is shown', async () => {
  mockOpen.mockResolvedValue(row('r1', 'in_review', '2026-10-19T10:00:00Z', { staff_note: 'from another admin' }));
  mockSet.mockResolvedValue(row('r1', 'rejected', '2026-10-19T10:00:00Z', { staff_note: 'newer note' }));
  mockListAll.mockResolvedValue([]);
  await render(<RequestCardScreen />);
  await screen.findByText('description r1');
  await fireEvent.press(screen.getByText('Declined'));
  await waitFor(() => expect(mockSet).toHaveBeenCalledWith('r1', 'rejected', undefined));
  await waitFor(() => expect(screen.getByDisplayValue('newer note')).toBeTruthy());
});

test('a cleared note is sent as empty', async () => {
  mockOpen.mockResolvedValue(row('r1', 'in_review', '2026-10-19T10:00:00Z', { staff_note: 'old' }));
  mockSet.mockResolvedValue(row('r1', 'rejected', '2026-10-19T10:00:00Z'));
  mockListAll.mockResolvedValue([]);
  await render(<RequestCardScreen />);
  await screen.findByText('description r1');
  await fireEvent.changeText(screen.getByDisplayValue('old'), '  ');
  await fireEvent.press(screen.getByText('Declined'));
  await waitFor(() => expect(mockSet).toHaveBeenCalledWith('r1', 'rejected', ''));
});

test('stored contacts cannot inject into tel and mailto links', async () => {
  mockOpen.mockResolvedValue(row('r1', 'in_review', 'x', { phone: '+7 700;ext=9', email: 'x?bcc=a@b.kz' }));
  mockListAll.mockResolvedValue([]);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await render(<RequestCardScreen />);
  await screen.findByText('description r1');
  await fireEvent.press(screen.getByText('+7 700;ext=9'));
  expect(open).toHaveBeenCalledWith('tel:+77009');
  await fireEvent.press(screen.getByText('x?bcc=a@b.kz'));
  expect(open).toHaveBeenCalledWith('mailto:x%3Fbcc%3Da@b.kz');
});
