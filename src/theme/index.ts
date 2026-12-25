import { Appearance, useColorScheme, type TextStyle } from 'react-native';

export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type AppearanceChoice = (typeof APPEARANCES)[number];

/** Override the system light/dark setting; 'system' hands control back. */
export function applyAppearance(choice: string | null): void {
  Appearance.setColorScheme?.(choice === 'light' || choice === 'dark' ? choice : 'unspecified');
}

/**
 * Cool neutrals with one violet accent, serif headlines, soft corners.
 *
 * Depth is declared once, as a hairline border plus a flat surface — this is a printed-lookbook
 * system, not a shadowed dashboard. `rule` is the fainter line used to divide content inside a
 * surface; `border` is the structural edge around one.
 */
export interface Theme {
  dark: boolean;
  bg: string;
  bgElevated: string;
  card: string;
  /** Structural hairline around a surface. */
  border: string;
  /** Edge of something you can press or type into: 3:1 against every surface (WCAG 1.4.11). */
  controlBorder: string;
  /** Fainter hairline that divides content inside a surface. */
  rule: string;
  text: string;
  muted: string;
  /** Lowest-emphasis text: disabled glyphs and placeholders. */
  faint: string;
  accent: string;
  accentPressed: string;
  /** Soft warm wash behind selected or accented content. */
  accentSoft: string;
  onAccent: string;
  /**
   * Constant dark wash for controls sitting on a photo or camera preview. Not a surface colour:
   * it stays dark in both themes so white glyphs stay legible over arbitrary imagery.
   */
  scrim: string;
  success: string;
  warn: string;
  danger: string;
}

const darkTheme: Theme = {
  dark: true,
  bg: '#0F0E17',
  bgElevated: '#1A1928',
  card: '#222034',
  border: '#3A3753',
  controlBorder: '#8682A3',
  rule: '#2E2C42',
  text: '#F3F2FA',
  muted: '#ABA8C2',
  faint: '#8F8CA8',
  accent: '#A996FF',
  accentPressed: '#937DF5',
  accentSoft: '#352B63',
  onAccent: '#140F2E',
  scrim: 'rgba(12, 11, 20, 0.72)',
  success: '#5FD3A5',
  warn: '#F0BC62',
  danger: '#FF8095',
};

const lightTheme: Theme = {
  dark: false,
  bg: '#F6F5FB',
  bgElevated: '#FFFFFF',
  card: '#FFFFFF',
  border: '#D9D6E8',
  controlBorder: '#85829C',
  rule: '#E3E0EE',
  text: '#16142B',
  muted: '#56536E',
  faint: '#6B6884',
  accent: '#5B3DF5',
  accentPressed: '#4A2FD4',
  accentSoft: '#ECE8FF',
  onAccent: '#FFFFFF',
  scrim: 'rgba(12, 11, 20, 0.72)',
  success: '#0F7A54',
  warn: '#8A5300',
  danger: '#C4283F',
};

export function useTheme(): Theme {
  const scheme = useColorScheme();
  return scheme === 'light' ? lightTheme : darkTheme;
}

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/** Soft corners throughout; pills for chips. */
export const radius = {
  sm: 6,
  md: 14,
  lg: 20,
  pill: 999,
} as const;

/** Loaded in app/_layout.tsx. Android falls back to its own serif for the moment before it arrives. */
export const serif = 'Fraunces_600SemiBold';

/**
 * One scale, with real line heights. Serif carries display, title and heading; the sans stack
 * carries reading text and controls. Line heights are set so long copy never crowds.
 */
export const type = {
  display: { fontFamily: serif, fontSize: 34, lineHeight: 40, fontWeight: '400' as const, letterSpacing: -0.6 },
  title: { fontFamily: serif, fontSize: 28, lineHeight: 34, fontWeight: '400' as const, letterSpacing: -0.4 },
  heading: { fontFamily: serif, fontSize: 20, lineHeight: 26, fontWeight: '400' as const, letterSpacing: -0.1 },
  /** Lead paragraph under a page title. */
  lede: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const },
  eyebrow: { fontSize: 11, lineHeight: 15, fontWeight: '700' as const, letterSpacing: 1.3, textTransform: 'uppercase' as const },
} satisfies Record<string, TextStyle>;

/** Numerals that line up in columns: stats, prices, dates, counts. */
export const numeric: TextStyle = { fontVariant: ['tabular-nums'] };
