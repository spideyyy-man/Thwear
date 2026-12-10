/** How a packing list's dates read: a range, one open end, or nothing. */
import { formatIsoDate } from '../garments/money';

export function packingDates(start: string | null, end: string | null): string | null {
  const a = start ? formatIsoDate(start) : null;
  const b = end ? formatIsoDate(end) : null;
  if (a && b) return a === b ? a : `${a} \u2013 ${b}`;
  if (a) return `From ${a}`;
  if (b) return `Until ${b}`;
  return null;
}

/**
 * Days covered by a trip, inclusive. Counted in UTC day-parts so a daylight-saving change between
 * two local dates cannot add or drop a day.
 */
export function tripDays(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

/** "5 of 9 packed", or the finished sentence. */
export function packedLabel(packed: number, total: number): string {
  if (total === 0) return 'Nothing added yet';
  if (packed === total) return 'Everything is packed';
  return `${packed} of ${total} packed`;
}
