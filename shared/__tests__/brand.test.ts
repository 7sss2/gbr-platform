import { brand } from '../brand';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('brand tokens', () => {
  it('exposes the approved palette', () => {
    expect(brand.colors).toMatchObject({
      navy: '#233C59',
      navyDark: '#1B2F46',
      ink: '#262626',
      muted: '#5B6B7F',
      line: '#D9E0E8',
      chip: '#EAF0F6',
      bg: '#F6F8FB',
      surface: '#FFFFFF',
      success: '#1F6B45',
      successBg: '#E5F2EA',
      warning: '#7A4A00',
      warningBg: '#FFF1D6',
      danger: '#B3261E',
      dangerBg: '#FCE8E6',
      line2: '#C3CDD9',
      mutedLight: '#8A96A8',
      dangerBorder: '#F0B8B3',
      onNavy: '#FFFFFF',
      onNavyMuted: '#B7C6D9',
      overlay: 'rgba(35,60,89,0.45)',
    });
  });

  it('has exactly the agreed colour keys', () => {
    expect(Object.keys(brand.colors).sort()).toEqual(
      ['navy', 'navyDark', 'ink', 'muted', 'mutedLight', 'line', 'line2', 'chip', 'bg', 'surface', 'success', 'successBg', 'warning', 'warningBg', 'danger', 'dangerBg', 'dangerBorder', 'onNavy', 'onNavyMuted', 'overlay'].sort(),
    );
  });

  it('uses the full product name', () => {
    expect(brand.name).toBe('Global Best of Records');
    expect(brand.shortName).toBe('GBR');
  });

  it('lists Montserrat weights 400 to 800', () => {
    expect(brand.fonts.family).toBe('Montserrat');
    expect(brand.fonts.weights).toEqual([400, 500, 600, 700, 800]);
  });

  it('keeps the agreed shape', () => {
    expect(brand.radii).toEqual({ card: 12, button: 10, pill: 18 });
  });

  it('body text and white-on-navy meet 4.5:1', () => {
    const c = brand.colors;
    const pairs: [string, string, string][] = [
      ['ink on surface', c.ink, c.surface],
      ['ink on bg', c.ink, c.bg],
      ['muted on bg', c.muted, c.bg],
      ['muted on surface', c.muted, c.surface],
      ['navy on surface', c.navy, c.surface],
      ['onNavy on navy', c.onNavy, c.navy],
      ['onNavyMuted on navy', c.onNavyMuted, c.navy],
      ['success on successBg', c.success, c.successBg],
      ['warning on warningBg', c.warning, c.warningBg],
      ['danger on dangerBg', c.danger, c.dangerBg],
    ];
    for (const [label, fg, bg] of pairs) {
      expect(contrast(fg, bg), label).toBeGreaterThanOrEqual(4.5);
    }
  });
});
