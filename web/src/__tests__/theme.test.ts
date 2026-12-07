import { brand } from '@shared/brand';
import { theme } from '../theme';

test('navy shade 8 is the brand navy and is the primary colour', () => {
  expect(theme.primaryColor).toBe('navy');
  expect(theme.colors!.navy![8]).toBe(brand.colors.navy);
});

test('danger shade 8 is the brand danger colour', () => {
  expect(theme.colors!.danger![8]).toBe(brand.colors.danger);
});

test('no colour named gbrRed remains', () => {
  expect(Object.keys(theme.colors ?? {})).not.toContain('gbrRed');
});

test('headings and body use Montserrat', () => {
  expect(theme.fontFamily).toMatch(/^Montserrat/);
  expect(theme.headings?.fontFamily).toMatch(/^Montserrat/);
});
