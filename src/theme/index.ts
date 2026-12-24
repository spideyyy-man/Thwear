import { Appearance, useColorScheme, type TextStyle } from 'react-native';

export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type AppearanceChoice = (typeof APPEARANCES)[number];

/** Override the system light/dark setting; 'system' hands control back. */
export function applyAppearance(choice: string | null): void {
  Appearance.setColorScheme?.(choice === 'light' || choice === 'dark' ? choice : 'unspecified');
}

/**
 * Editorial tokens: warm paper and ink, serif headlines, square edges.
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
  bg: '#12100E',
  bgElevated: '#1B1815',
  card: '#1D1916',
  border: '#3A332B',
  controlBorder: '#756D62',
  rule: '#2A241F',
  text: '#F5F0E8',
  muted: '#B0A79A',
  faint: '#948C80',
  accent: '#E7CDAC',
  accentPressed: '#D3B892',
  accentSoft: '#2A211B',
  onAccent: '#17120C',
  scrim: 'rgba(18, 16, 14, 0.72)',
  success: '#86CFA2',
  warn: '#E9B45F',
  danger: '#F4837B',
};

const lightTheme: Theme = {
  dark: false,
  bg: '#F7F4EF',
  bgElevated: '#FFFDF9',
  card: '#FFFDF9',
  border: '#E1D9CD',
  controlBorder: '#8C8479',
  rule: '#EBE4DA',
  text: '#1A1714',
  muted: '#605850',
  faint: '#716A61',
  accent: '#7A3B2E',
  accentPressed: '#5F2D23',
  accentSoft: '#F1E3DE',
  onAccent: '#FFFDF9',
  scrim: 'rgba(18, 16, 14, 0.72)',
  success: '#2E6B47',
  warn: '#855711',
  danger: '#A8322C',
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

/** Square-by-default edges: the editorial signature. Pills only for small controls. */
export const radius = {
  sm: 2,
  md: 4,
  lg: 8,
  pill: 999,
} as const;

/** Loaded in app/_layout.tsx. Android falls back to its own serif for the moment before it arrives. */
export const serif = 'Fraunces_400Regular';

/**
 * One scale, with real line heights. Serif carries display, title and heading; the sans stack
 * carries reading text and controls. Line heights are set so long copy never crowds.
 */
export const type = {
  display: { fontFamily: serif, fontSize: 34, lineHeight: 40, fontWeight: '400' as const, letterSpacing: -0.6 },
  title: { fontFamily: serif, fontSize: 26, lineHeight: 31, fontWeight: '400' as const, letterSpacing: -0.4 },
  heading: { fontFamily: serif, fontSize: 19, lineHeight: 25, fontWeight: '400' as const, letterSpacing: -0.1 },
  /** Lead paragraph under a page title. */
  lede: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' as const },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' as const },
  caption: { fontSize: 12, lineHeight: 17, fontWeight: '500' as const },
  eyebrow: { fontSize: 11, lineHeight: 15, fontWeight: '700' as const, letterSpacing: 1.3, textTransform: 'uppercase' as const },
} satisfies Record<string, TextStyle>;

/** Numerals that line up in columns: stats, prices, dates, counts. */
export const numeric: TextStyle = { fontVariant: ['tabular-nums'] };
