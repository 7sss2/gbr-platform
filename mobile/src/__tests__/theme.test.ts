import * as themeModule from '../theme';
import { colors, fonts, radii } from '../theme';
import { appFonts } from '../fonts';
import { brand } from '../../../shared/brand';

test('colors are the brand palette with the red logo scheme on top', () => {
  expect(colors).toMatchObject({ ...brand.colors, ...brand.redScheme, white: brand.colors.surface });
});

test('old red tokens are gone', () => {
  const keys = Object.keys(colors);
  for (const old of ['red', 'redDark', 'accentOnNavy', 'onNavySoft', 'navyLine']) expect(keys).not.toContain(old);
});

test('every fonts value is loaded by the root layout', () => {
  for (const name of Object.values(fonts)) expect(Object.keys(appFonts)).toContain(name);
});

test('fonts are Montserrat weights', () => {
  expect(fonts).toEqual({
    heading: 'Montserrat_800ExtraBold',
    headingMedium: 'Montserrat_700Bold',
    regular: 'Montserrat_400Regular',
    medium: 'Montserrat_500Medium',
    semibold: 'Montserrat_600SemiBold',
    bold: 'Montserrat_700Bold',
  });
});

test('radii follow the brand shape', () => {
  expect(radii.card).toBe(brand.radii.card);
  expect(radii.button).toBe(brand.radii.button);
  expect(radii.pill).toBe(brand.radii.pill);
});

test('theme has no shadow export and offers a flat edge instead', () => {
  expect('shadow' in themeModule).toBe(false);
  expect(themeModule.edge).toEqual({ borderWidth: 1, borderColor: brand.redScheme.line });
});
