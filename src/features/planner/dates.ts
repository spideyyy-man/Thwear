/**
 * Calendar days are 'YYYY-MM-DD' strings in the device's LOCAL time. Never use toISOString() for a
 * day: it converts to UTC and can shift the date. Weeks start on Monday.
 */
export function toDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local noon, so daylight-saving changes cannot move the day. */
export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
}

export function addDays(key: string, days: number): string {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

export function weekOf(key: string): string[] {
  const monday = addDays(key, -((fromDateKey(key).getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** The same day in another month, or that month's last day when it is shorter. */
export function addMonths(key: string, months: number): string {
  const d = fromDateKey(key);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + months + 1, 0, 12);
  return toDateKey(new Date(lastDay.getFullYear(), lastDay.getMonth(), Math.min(d.getDate(), lastDay.getDate()), 12));
}

/** Every day of the whole weeks that cover the month of `key`. */
export function monthOf(key: string): string[] {
  const first = `${key.slice(0, 7)}-01`;
  const end = weekOf(addDays(addMonths(first, 1), -1))[6]!;
  const days: string[] = [];
  for (let d = weekOf(first)[0]!; d <= end; d = addDays(d, 1)) days.push(d);
  return days;
}

export function formatMonth(key: string): string {
  return fromDateKey(`${key.slice(0, 7)}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** Says the year only when it is not this one. */
export function formatDay(key: string): string {
  const date = fromDateKey(key);
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year });
}
