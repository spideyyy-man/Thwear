/**
 * Which trip Home should nudge about, and how its start reads. No notifications module and no
 * permission: the reminder is a row on the home screen while the trip is close enough to matter.
 */
import type { PackingList } from './repository';

/** A trip is worth a nudge for two weeks before it starts, and while it is under way. */
export const TRIP_REMINDER_DAYS = 14;

export interface TripReminder {
  list: PackingList;
  /** "Today", "Tomorrow", "In 5 days" or "Started 2 days ago". */
  when: string;
}

/** Whole days from `today` to `date`, compared in UTC day-parts so a clock change adds none. */
export function daysUntil(date: string, today: string): number | null {
  const from = Date.parse(`${today}T00:00:00Z`);
  const to = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.round((to - from) / 86_400_000);
}

/** How a trip's start day reads relative to today, or null when the date is unusable. */
export function tripWhen(start: string, today: string): string | null {
  const days = daysUntil(start, today);
  if (days == null) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days > 1) return `In ${days} days`;
  if (days === -1) return 'Started yesterday';
  return `Started ${-days} days ago`;
}

/**
 * The nearest trip worth a reminder: a list with a start date, not yet packed in full, either
 * starting within `windowDays` or already under way. A trip with no end date counts as under way
 * for the same window after it started. A trip still to start comes before one under way, whose packing is
 * mostly over. Nothing here changes data; a list with no dates never
 * reminds, because there is no day to remind about.
 */
export function tripReminder(
  lists: PackingList[],
  today: string,
  windowDays = TRIP_REMINDER_DAYS,
): TripReminder | null {
  const candidates: Array<TripReminder & { startsIn: number }> = [];
  for (const list of lists) {
    if (list.item_count > 0 && list.packed_count >= list.item_count) continue;
    if (!list.start_date) continue;
    const startsIn = daysUntil(list.start_date, today);
    if (startsIn == null || startsIn > windowDays) continue;
    const endsIn = list.end_date ? daysUntil(list.end_date, today) : null;
    const over = endsIn != null ? endsIn < 0 : startsIn < -windowDays;
    if (over) continue;
    candidates.push({ list, startsIn, when: tripWhen(list.start_date, today) ?? 'Soon' });
  }
  if (candidates.length === 0) return null;
  // Started trips rank after every coming one, the latest start first.
  const rank = ({ startsIn }: { startsIn: number }) => (startsIn < 0 ? windowDays - startsIn : startsIn);
  const best = candidates.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  return { list: best.list, when: best.when };
}
