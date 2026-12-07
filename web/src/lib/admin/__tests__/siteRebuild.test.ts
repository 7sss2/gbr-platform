import { notifications } from '@mantine/notifications';
import { callFunction } from '../../functions';
import i18n from '../../i18n';
import { triggerSiteRebuild } from '../siteRebuild';

vi.mock('../../supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.stubEnv('VITE_SUPABASE_URL', 'http://x.test');
vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'k');
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
const reply = (status: number, body: unknown) => mockFetch.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));

beforeEach(() => {
  mockFetch.mockReset();
  vi.mocked(notifications.show).mockReset();
});

test('asks the site-rebuild function and says the update is queued, not done', async () => {
  reply(200, { ok: true });
  await triggerSiteRebuild();
  expect(String(mockFetch.mock.calls[0][0])).toBe('http://x.test/functions/v1/site-rebuild');
  expect(notifications.show).toHaveBeenCalledTimes(1);
  expect(notifications.show).toHaveBeenCalledWith({ color: 'teal', message: i18n.t('admin.siteUpdateQueued') });
  expect(i18n.t('admin.siteUpdateQueued')).toMatch(/queued/i);
  expect(i18n.t('admin.siteUpdateQueued')).not.toMatch(/\bupdated\b/i);
});

test('the real error path: a 503 {error: SITE_HOOK_NOT_CONFIGURED} body is the normal local state, no warning', async () => {
  reply(503, { error: 'SITE_HOOK_NOT_CONFIGURED' });
  await expect(callFunction('site-rebuild', { body: {} })).rejects.toMatchObject({ status: 503, code: 'SITE_HOOK_NOT_CONFIGURED' });
  await expect(triggerSiteRebuild()).resolves.toBeUndefined();
  expect(notifications.show).not.toHaveBeenCalled();
});

test('a failed rebuild warns and does not throw, so the save stays', async () => {
  reply(502, { error: 'SITE_HOOK_FAILED' });
  await expect(triggerSiteRebuild()).resolves.toBeUndefined();
  expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: 'yellow' }));
});

test('a network error warns too', async () => {
  mockFetch.mockRejectedValue(new Error('offline'));
  await expect(triggerSiteRebuild()).resolves.toBeUndefined();
  expect(notifications.show).toHaveBeenCalledTimes(1);
});
