// Single source of truth for GBR brand values. Mobile and web themes derive from this file;
// nothing else in the apps may contain a colour literal or a font name.
export const brand = {
  name: 'Global Best of Records',
  shortName: 'GBR',
  // Public copy of the red logo for e-mails (web/public/email-logo.png on the production portal).
  emailLogoUrl: 'https://portal.globalbestrecords.org/email-logo.png',
  colors: {
    navy: '#233C59',
    navyDark: '#1B2F46',
    ink: '#262626',
    muted: '#5B6B7F',
    mutedLight: '#8A96A8',
    line: '#D9E0E8',
    line2: '#C3CDD9',
    chip: '#EAF0F6',
    bg: '#F6F8FB',
    surface: '#FFFFFF',
    success: '#1F6B45',
    successBg: '#E5F2EA',
    warning: '#7A4A00',
    warningBg: '#FFF1D6',
    danger: '#B3261E',
    dangerBg: '#FCE8E6',
    dangerBorder: '#F0B8B3',
    onNavy: '#FFFFFF',
    onNavyMuted: '#B7C6D9',
    overlay: 'rgba(35,60,89,0.45)',
  },
  // The red GBR logo (2026-10-27): red, white and charcoal. The mobile app lays it over `colors`;
  // `navy` keeps its role (primary dark tone for text and buttons) and becomes charcoal there.
  redScheme: {
    navy: '#231F20',
    navyDark: '#121011',
    ink: '#231F20',
    muted: '#6B6667',
    mutedLight: '#9C9798',
    line: '#ECE8E8',
    line2: '#D6D1D1',
    chip: '#F4F1F1',
    bg: '#F8F6F6',
    onNavyMuted: '#BFBABA',
    overlay: 'rgba(35,31,32,0.45)',
    accent: '#BC0310',
    accentDark: '#86020B',
    accentSoft: '#FBE9EA',
    onAccent: '#FFFFFF',
    onAccentMuted: 'rgba(255,255,255,0.72)',
    photoShade: 'rgba(18,16,17,0.55)',
  },
  fonts: {
    family: 'Montserrat',
    weights: [400, 500, 600, 700, 800],
  },
  radii: { card: 12, button: 10, pill: 18 },
} as const;

export type BrandColors = typeof brand.colors;
