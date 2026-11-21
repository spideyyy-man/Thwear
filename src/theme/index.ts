import { useColorScheme } from 'react-native';

/** Premium, restrained design tokens. One system for light + dark. */
const palette = {
  ink: '#0E0E12',
  ink2: '#16161D',
  card: '#1C1C25',
  cardLight: '#FFFFFF',
  surfaceLight: '#F4F4F7',
  line: '#2A2A35',
  lineLight: '#E6E6EC',
  textDark: '#F6F6F8',
  textLight: '#14141A',
  mutedDark: '#9A9AA8',
  mutedLight: '#6B6B78',
  accent: '#6C8CFF',
  accentPressed: '#5577F5',
  success: '#4CC38A',
  warn: '#E8A13A',
  danger: '#E5484D',
};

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
  bg: palette.ink,
  bgElevated: palette.ink2,
  card: palette.card,
  border: palette.line,
  text: palette.textDark,
  muted: palette.mutedDark,
  accent: palette.accent,
  accentPressed: palette.accentPressed,
  success: palette.success,
  warn: palette.warn,
  danger: palette.danger,
  onAccent: '#0B0B10',
};

const lightTheme: Theme = {
  dark: false,
  bg: palette.surfaceLight,
  bgElevated: '#FFFFFF',
  card: palette.cardLight,
  border: palette.lineLight,
  text: palette.textLight,
  muted: palette.mutedLight,
  accent: palette.accentPressed,
  accentPressed: '#3E5FE0',
  success: '#1F9D63',
  warn: '#B5791F',
  danger: '#C4393D',
  onAccent: '#FFFFFF',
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
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
} as const;

export const type = {
  display: { fontSize: 30, fontWeight: '700' as const, letterSpacing: -0.5 },
  title: { fontSize: 22, fontWeight: '700' as const, letterSpacing: -0.3 },
  heading: { fontSize: 17, fontWeight: '600' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  label: { fontSize: 13, fontWeight: '600' as const },
  caption: { fontSize: 12, fontWeight: '500' as const },
} as const;
