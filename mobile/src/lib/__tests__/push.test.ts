const mockRpc = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('../staff/roles', () => ({ useStaffKind: () => ({ kind: null, loading: false }) }));
const mockEq = jest.fn();
const mockDelete = jest.fn(() => ({ eq: (...a: unknown[]) => mockEq(...a) }));
const mockFrom = jest.fn((_table: string) => ({ delete: () => mockDelete() }));
jest.mock('../supabase', () => ({
  supabase: { rpc: (...a: unknown[]) => mockRpc(...a), from: (t: string) => mockFrom(t) },
}));
const mockDevice = { isDevice: true };
jest.mock('expo-device', () => ({ get isDevice() { return mockDevice.isDevice; } }));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'proj-1' } } }, easConfig: undefined } }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getExpoPushTokenAsync: jest.fn(),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
  getLastNotificationResponse: jest.fn(),
}));

import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { pushTarget, registerForPush, registerForPushQuietly, unregisterPush } from '../push';

const N = Notifications as jest.Mocked<typeof Notifications>;
const device = mockDevice;
const constants = Constants as unknown as { expoConfig: { extra?: { eas?: { projectId?: string } } }; easConfig?: { projectId?: string } };

beforeEach(() => {
  jest.clearAllMocks();
  device.isDevice = true;
  constants.expoConfig = { extra: { eas: { projectId: 'proj-1' } } };
  constants.easConfig = undefined;
  Platform.OS = 'ios';
  N.getPermissionsAsync.mockResolvedValue({ status: 'undetermined', granted: false } as never);
  N.requestPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true } as never);
  N.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[abc]', type: 'expo' } as never);
  mockRpc.mockResolvedValue({ error: null });
  mockEq.mockResolvedValue({ error: null });
});

describe('registerForPush', () => {
  test('simulator is unsupported', async () => {
    device.isDevice = false;
    expect(await registerForPush()).toBe('unsupported');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('missing projectId is unsupported', async () => {
    constants.expoConfig = {};
    expect(await registerForPush()).toBe('unsupported');
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('projectId falls back to easConfig', async () => {
    constants.expoConfig = {};
    constants.easConfig = { projectId: 'proj-2' };
    expect(await registerForPush()).toBe('registered');
    expect(N.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'proj-2' });
  });

  test('denied permission registers nothing', async () => {
    N.requestPermissionsAsync.mockResolvedValue({ status: 'denied', granted: false } as never);
    expect(await registerForPush()).toBe('denied');
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('granted registers the token with the platform', async () => {
    expect(await registerForPush()).toBe('registered');
    expect(N.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'proj-1' });
    expect(mockRpc).toHaveBeenCalledWith('register_push_token', { p_token: 'ExponentPushToken[abc]', p_platform: 'ios' });
  });

  test('already granted does not prompt again', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true } as never);
    expect(await registerForPush()).toBe('registered');
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  test('silent mode never prompts when permission is not granted', async () => {
    expect(await registerForPush({ prompt: false })).toBe('denied');
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test('previously denied is not asked again', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'denied', granted: false, canAskAgain: false } as never);
    expect(await registerForPush()).toBe('denied');
    expect(N.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  test('an RPC error is thrown to the caller', async () => {
    mockRpc.mockResolvedValue({ error: new Error('boom') });
    await expect(registerForPush()).rejects.toThrow('boom');
  });
});

describe('registerForPushQuietly', () => {
  test('a rejected registration logs a warning instead of throwing', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    N.getExpoPushTokenAsync.mockRejectedValue(new Error('no FCM'));
    await expect(registerForPushQuietly(true)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith('push registration failed', expect.any(Error));
    warn.mockRestore();
  });
});

describe('pushTarget', () => {
  test('admin goes to the request card', () => {
    expect(pushTarget({ request_id: 'r1' }, { isAdmin: true })).toEqual({ pathname: '/staff/request/[id]', params: { id: 'r1' } });
  });
  test('applicant goes to the cabinet', () => {
    expect(pushTarget({ request_id: 'r1' }, null)).toEqual({ pathname: '/(tabs)/cabinet' });
  });
  test('a push without request_id goes nowhere', () => {
    expect(pushTarget({}, null)).toBeNull();
    expect(pushTarget(undefined, { isAdmin: true })).toBeNull();
  });
});

describe('unregisterPush', () => {
  test('deletes this device token (the one registered in this run)', async () => {
    N.getPermissionsAsync.mockResolvedValue({ status: 'granted', granted: true } as never);
    await registerForPush();
    N.getExpoPushTokenAsync.mockClear();
    await unregisterPush();
    expect(mockFrom).toHaveBeenCalledWith('push_tokens');
    expect(mockEq).toHaveBeenCalledWith('token', 'ExponentPushToken[abc]');
    expect(N.getExpoPushTokenAsync).not.toHaveBeenCalled();
  });

  test('without a registration in this run it asks Expo for the device token', async () => {
    N.getExpoPushTokenAsync.mockResolvedValue({ data: 'ExponentPushToken[dev]', type: 'expo' } as never);
    await unregisterPush();
    expect(mockEq).toHaveBeenCalledWith('token', 'ExponentPushToken[dev]');
  });

  test('a simulator has nothing to remove', async () => {
    device.isDevice = false;
    await unregisterPush();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  test('a failure is logged, never thrown (sign-out must go on)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockEq.mockResolvedValue({ error: new Error('offline') });
    await expect(unregisterPush()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('push unregistration failed', expect.any(Error));
    warn.mockRestore();
  });
});
