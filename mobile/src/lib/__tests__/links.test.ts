describe('links', () => {
  beforeEach(() => jest.resetModules());

  test('recordUrl uses EXPO_PUBLIC_LINK_BASE without a trailing slash', () => {
    process.env.EXPO_PUBLIC_LINK_BASE = 'exp://192.168.1.76:8081/--/';
    const { recordUrl } = require('../links');
    expect(recordUrl('GBR-WR-2026-KZ-000001')).toBe('exp://192.168.1.76:8081/--/r/GBR-WR-2026-KZ-000001');
  });

  test('default base is https://gbr.example', () => {
    delete process.env.EXPO_PUBLIC_LINK_BASE;
    const { LINK_BASE } = require('../links');
    expect(LINK_BASE).toBe('https://gbr.example');
  });

  test('parseScanned understands https, Expo Go and plain text', () => {
    const { parseScanned } = require('../links');
    expect(parseScanned('https://gbr.example/r/GBR-WR-2026-KZ-000001')).toBe('GBR-WR-2026-KZ-000001');
    expect(parseScanned('exp://192.168.1.76:8081/--/r/GBR-WR-2026-KZ-000002?x=1')).toBe('GBR-WR-2026-KZ-000002');
    expect(parseScanned('GBR-WR-2026-KZ-000003')).toBeNull();
  });

  test('policyHref: null or empty hides the link, the <PORTAL> placeholder resolves to the portal', () => {
    process.env.EXPO_PUBLIC_PORTAL_URL = 'https://portal.test/';
    const { policyHref } = require('../links');
    expect(policyHref(null)).toBeNull();
    expect(policyHref('  ')).toBeNull();
    expect(policyHref('<PORTAL>/privacy')).toBe('https://portal.test/privacy');
    expect(policyHref('https://gbr.kz/privacy-v2')).toBe('https://gbr.kz/privacy-v2');
  });
});
