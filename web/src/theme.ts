import { createTheme, type MantineColorsTuple } from '@mantine/core';
import { brand } from '@shared/brand';

const channels = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (rgb: number[]): string => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (hex: string, withRgb: [number, number, number], amount: number): string =>
  toHex(channels(hex).map((c, i) => c + (withRgb[i] - c) * amount));

// Mantine's 10-step scale for one brand colour: shades 0-7 are tints towards white, shade 8 is the brand value itself, shade 9 is a darker press state.
const TINTS = [0.92, 0.84, 0.68, 0.5, 0.34, 0.2, 0.1, 0.05] as const;
function scale(hex: string): MantineColorsTuple {
  const tints = TINTS.map((t) => mix(hex, [255, 255, 255], t));
  return [...tints, hex, mix(hex, [0, 0, 0], 0.2)] as unknown as MantineColorsTuple;
}

const { colors } = brand;

export const theme = createTheme({
  primaryColor: 'navy',
  primaryShade: { light: 8, dark: 4 },
  colors: { navy: scale(colors.navy), danger: scale(colors.danger), steel: scale(colors.muted) },
  fontFamily: `${brand.fonts.family}, system-ui, -apple-system, sans-serif`,
  headings: { fontFamily: `${brand.fonts.family}, system-ui, sans-serif`, fontWeight: '700' },
  defaultRadius: 'md',
});
