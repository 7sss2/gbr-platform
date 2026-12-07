import { brand } from '../../shared/brand';

export const colors = { ...brand.colors, ...brand.redScheme, white: brand.colors.surface } as const;

export const fonts = {
  heading: 'Montserrat_800ExtraBold',
  headingMedium: 'Montserrat_700Bold',
  regular: 'Montserrat_400Regular',
  medium: 'Montserrat_500Medium',
  semibold: 'Montserrat_600SemiBold',
  bold: 'Montserrat_700Bold',
} as const;

export const radii = {
  card: brand.radii.card,
  cardLg: brand.radii.card + 4,
  button: brand.radii.button,
  pill: brand.radii.pill,
} as const;

/** Flat card edge: a 1 px hairline instead of a shadow. */
export const edge = { borderWidth: 1, borderColor: brand.redScheme.line } as const;
