import { consentGate, getConsentStatus, getCurrentPolicy, giveConsent, nextAfterConsent, withdrawConsent } from '../consent';

const mockRpc = jest.fn();
const mockMaybeSingle = jest.fn();
jest.mock('../supabase', () => ({
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    from: () => ({ select: () => ({ order: () => ({ limit: () => ({ maybeSingle: () => mockMaybeSingle() }) }) }) }),
  },
}));

beforeEach(() => { mockRpc.mockReset(); mockMaybeSingle.mockReset(); });

test('getConsentStatus maps the jsonb to camelCase', async () => {
  mockRpc.mockResolvedValue({ data: { current_version: 'v2', pd_processing: true, public_registry: false }, error: null });
  expect(await getConsentStatus()).toEqual({ currentVersion: 'v2', pdProcessing: true, publicRegistry: false });
  expect(mockRpc).toHaveBeenCalledWith('consent_status');
});

test('getConsentStatus throws the RPC error', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'UNAUTHENTICATED' } });
  await expect(getConsentStatus()).rejects.toEqual({ message: 'UNAUTHENTICATED' });
});

test('giveConsent and withdrawConsent call their RPCs with the purpose', async () => {
  mockRpc.mockResolvedValue({ data: null, error: null });
  await giveConsent('public_registry', 'v2');
  expect(mockRpc).toHaveBeenLastCalledWith('consent_give', { p_purpose: 'public_registry', p_version: 'v2' });
  await withdrawConsent('public_registry');
  expect(mockRpc).toHaveBeenLastCalledWith('consent_withdraw', { p_purpose: 'public_registry' });
});

test('giveConsent throws when the server refuses', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'BAD_REQUEST' } });
  await expect(giveConsent('pd_processing', 'old')).rejects.toEqual({ message: 'BAD_REQUEST' });
});

test('getCurrentPolicy returns the latest policy row', async () => {
  mockMaybeSingle.mockResolvedValue({ data: { version: 'v2', url: 'https://x/privacy' }, error: null });
  expect(await getCurrentPolicy()).toEqual({ version: 'v2', url: 'https://x/privacy' });
});

describe('consentGate', () => {
  test('a signed-in user without pd_processing is sent to /consent', () => {
    expect(consentGate({ signedIn: true, pdProcessing: false, pathname: '/cabinet' })).toBe('/consent');
  });
  test.each([
    ['anonymous browsing', { signedIn: false, pdProcessing: null, pathname: '/verify' }],
    ['status still unknown', { signedIn: true, pdProcessing: null, pathname: '/cabinet' }],
    ['consent given', { signedIn: true, pdProcessing: true, pathname: '/cabinet' }],
    ['already on the consent screen', { signedIn: true, pdProcessing: false, pathname: '/consent' }],
    ['signed out (or deleted) from the consent screen', { signedIn: false, pdProcessing: false, pathname: '/cabinet' }],
  ])('no redirect: %s', (_n, input) => {
    expect(consentGate(input)).toBeNull();
  });
});

describe('consentGate keeps where the user was heading', () => {
  const gate = (pathname: string, returnTo?: string) => consentGate({ signedIn: true, pdProcessing: false, pathname, returnTo });

  test('a new account caught on the auth screen carries its returnTo', () => {
    expect(gate('/auth/sign-up', '/request/new')).toBe('/consent?returnTo=%2Frequest%2Fnew');
  });

  test('caught on the application form itself', () => {
    expect(gate('/request/new')).toBe('/consent?returnTo=%2Frequest%2Fnew');
  });

  test('no destination, or one that is not a local path, leaves a plain /consent', () => {
    expect(gate('/auth/sign-in')).toBe('/consent');
    expect(gate('/auth/sign-up', '//evil.example')).toBe('/consent');
    expect(gate('/cabinet')).toBe('/consent');
  });
});

test('after consent a new user keeps the destination through the profile, a named one goes straight there', () => {
  expect(nextAfterConsent(null, '/request/new')).toBe('/profile?returnTo=%2Frequest%2Fnew');
  expect(nextAfterConsent('Ana', '/request/new')).toBe('/request/new');
});

test('after consent a user without a name goes to the profile, others to the cabinet', () => {
  expect(nextAfterConsent(null)).toBe('/profile');
  expect(nextAfterConsent('  ')).toBe('/profile');
  expect(nextAfterConsent('Ana')).toBe('/(tabs)/cabinet');
});
