import { callFunction, FunctionError } from '../functions';

jest.mock('../supabase', () => ({
  supabase: { auth: { getSession: jest.fn(async () => ({ data: { session: { access_token: 'user-jwt' } } })) } },
}));

const fetchMock = jest.fn();
beforeEach(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://192.168.1.76:54321';
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'anon';
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const reply = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, text: () => Promise.resolve(JSON.stringify(body)) });

test('POST sends JSON, apikey and the user token', async () => {
  fetchMock.mockReturnValue(reply(200, { ok: true }));
  const out = await callFunction<{ ok: boolean }>('precheck', { body: { application_id: 'a', mode: 'dry_run' } });
  expect(out).toEqual({ ok: true });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://192.168.1.76:54321/functions/v1/precheck');
  expect(init.method).toBe('POST');
  expect(init.headers).toMatchObject({ apikey: 'anon', Authorization: 'Bearer user-jwt', 'Content-Type': 'application/json' });
  expect(JSON.parse(init.body)).toEqual({ application_id: 'a', mode: 'dry_run' });
});

test('GET encodes the query and can skip auth', async () => {
  fetchMock.mockReturnValue(reply(200, { results: [] }));
  await callFunction<never>('verify', { method: 'GET', query: { q: 'GBR WR' }, auth: false });
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('http://192.168.1.76:54321/functions/v1/verify?q=GBR+WR');
  expect(init.headers.Authorization).toBeUndefined();
  expect(init.body).toBeUndefined();
});

test('error bodies become FunctionError with code and body', async () => {
  fetchMock.mockReturnValue(reply(422, { error: 'INCOMPLETE', message: 'Application is incomplete', result: { ready: false } }));
  const err = await callFunction<never>('precheck', { body: {} }).catch((e: FunctionError) => e);
  expect(err).toBeInstanceOf(FunctionError);
  expect(err.status).toBe(422);
  expect(err.code).toBe('INCOMPLETE');
  expect(err.body.result).toEqual({ ready: false });
});

test('non-JSON error falls back to HTTP_<status>', async () => {
  fetchMock.mockReturnValue(Promise.resolve({ ok: false, status: 502, text: () => Promise.resolve('Bad gateway') }));
  const err = await callFunction<never>('verify', { method: 'GET' }).catch((e: FunctionError) => e);
  expect(err.code).toBe('HTTP_502');
});

test('network failure is NETWORK with status 0', async () => {
  fetchMock.mockRejectedValue(new TypeError('Network request failed'));
  const err = await callFunction<never>('verify', { method: 'GET' }).catch((e: FunctionError) => e);
  expect(err).toBeInstanceOf(FunctionError);
  expect(err.status).toBe(0);
  expect(err.code).toBe('NETWORK');
});
