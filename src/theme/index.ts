import { Appearance, Platform, useColorScheme } from 'react-native';

export const APPEARANCES = ['system', 'light', 'dark'] as const;
export type AppearanceChoice = (typeof APPEARANCES)[number];

/** Override the system light/dark setting; 'system' hands control back. */
export function applyAppearance(choice: string | null): void {
  Appearance.setColorScheme?.(choice === 'light' || choice === 'dark' ? choice : 'unspecified');
}

/** Editorial tokens: warm paper and ink, serif headlines, square edges. */
export interface Theme {
  dark: boolean;
  bg: string;
  bgElevated: string;
  card: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentPressed: string;
  success: string;
  warn: string;
  danger: string;
  onAccent: string;
}

const darkTheme: Theme = {
  dark: true,
  bg: '#12100E',
  bgElevated: '#1B1815',
  card: '#1B1815',
  border: '#36302A',
  text: '#F4EFE7',
  muted: '#AFA699',
  accent: '#E3C9A8',
  accentPressed: '#CDB08C',
  success: '#7CC79A',
  warn: '#E4AE55',
  danger: '#F2766F',
  onAccent: '#17120C',
};

const lightTheme: Theme = {
  dark: false,
  bg: '#F6F3EE',
  bgElevated: '#FFFDF9',
  card: '#FFFDF9',
  border: '#E3DCD0',
  text: '#1C1916',
  muted: '#655D53',
  accent: '#7A3B2E',
  accentPressed: '#5F2D23',
  success: '#2E6B47',
  warn: '#855711',
  danger: '#A8322C',
  onAccent: '#FFFDF9',
};

export function useTheme(): Theme {
  const scheme = useColorScheme();
  return scheme === 'light' ? lightTheme : darkTheme;
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 2,
  md: 4,
  lg: 8,
  pill: 999,
} as const;

const serif = Platform.select({ ios: 'Georgia', default: 'serif' });

export const type = {
  display: { fontFamily: serif, fontSize: 32, fontWeight: '400' as const, letterSpacing: -0.5 },
  title: { fontFamily: serif, fontSize: 25, fontWeight: '400' as const, letterSpacing: -0.2 },
  heading: { fontFamily: serif, fontSize: 18, fontWeight: '400' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  label: { fontSize: 13, fontWeight: '600' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
  eyebrow: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 1.4, textTransform: 'uppercase' as const },
};
