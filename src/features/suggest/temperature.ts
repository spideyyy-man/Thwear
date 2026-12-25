export type TempUnit = 'C' | 'F';

/** What was typed, as degrees Celsius: null when empty, 'invalid' when it is not a plausible whole number. */
export function parseTemperature(text: string, unit: TempUnit): number | null | 'invalid' {
  const typed = text.trim().replace('−', '-'); // some keyboards type a real minus sign
  if (!typed) return null;
  if (!/^-?\d{1,3}$/.test(typed)) return 'invalid';
  const celsius = unit === 'F' ? ((Number(typed) - 32) * 5) / 9 : Number(typed);
  return celsius < -50 || celsius > 55 ? 'invalid' : celsius;
}

export function formatTemperature(celsius: number, unit: TempUnit): string {
  return `${Math.round(unit === 'F' ? (celsius * 9) / 5 + 32 : celsius)}°${unit}`;
}
