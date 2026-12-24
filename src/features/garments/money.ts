/**
 * Pure money and calendar-day helpers for garment purchase fields. No DB, no RN — unit-tested
 * directly. Prices are kept as integer minor units (cents) everywhere so money never becomes a
 * float; conversion happens only at the text-input boundary.
 */

/** Largest accepted price, in cents (10 trillion). Guards against overflow and typos. */
const MAX_CENTS = 1_000_000_000_000_000;

/**
 * Parse a typed price like "49.99" (or "49,99") into integer cents.
 * Returns null for an empty field (meaning "clear it") and 'invalid' for anything unparsable.
 */
export function parsePriceToCents(text: string): number | null | 'invalid' {
  const trimmed = text.trim().replace(/\s/g, '').replace(/,/g, '.');
  if (!trimmed) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return 'invalid';
  const [whole, fraction = ''] = trimmed.split('.');
  const cents = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return 'invalid';
  return cents;
}

/** Render stored cents back into the editable text form ("49.99"). Empty when unset. */
export function centsToPriceText(cents: number | null): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(2);
}

/** Human-readable price for detail rows, e.g. "49.99 USD". Null when the price is unknown. */
export function formatMoney(cents: number | null, currency: string | null): string | null {
  if (cents == null) return null;
  const amount = (cents / 100).toFixed(2);
  return currency ? `${amount} ${currency}` : amount;
}

/**
 * Cost per wear in integer cents, rounded once per wear. Null when the price is unknown or the
 * garment has never been worn — dividing by zero wears would invent a number.
 */
export function costPerWearCents(priceCents: number | null, wears: number): number | null {
  if (priceCents == null || wears < 1) return null;
  return Math.round(priceCents / wears);
}

/**
 * A local 'YYYY-MM-DD' day this many calendar months before `from`, clamped to the last day of the
 * target month so 31 March minus one month lands on 28/29 February rather than spilling into March.
 * Used by the closet's "not worn in six months" filter.
 */
export function dateKeyMonthsAgo(months: number, from: Date = new Date()): string {
  const target = new Date(from.getFullYear(), from.getMonth() - months, 1, 12);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
  target.setDate(Math.min(from.getDate(), lastDay));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}`;
}

/** Digits as typed on a number pad become YYYY-MM-DD. */
export function formatDateInput(value: string): string {
  return value
    .replace(/\D/g, '')
    .slice(0, 8)
    .replace(/^(\d{4})(\d)/, '$1-$2')
    .replace(/^(\d{4}-\d{2})(\d)/, '$1-$2');
}

/** True for a real calendar day in 'YYYY-MM-DD' form. */
export function isIsoDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1000 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Display a calendar day without a UTC shift: components are read as local date parts. */
export function formatIsoDate(text: string | null): string | null {
  if (!text || !isIsoDate(text)) return null;
  const parts = text.split('-').map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  return new Date(year, month - 1, day).toLocaleDateString();
}

/** Normalise a typed currency code to upper-case ISO 4217. Empty becomes null; anything else null. */
export function normalizeCurrency(text: string): string | null {
  const code = text.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : null;
}

/** True when the field is empty or a valid three-letter code. */
export function isValidCurrencyText(text: string): boolean {
  return text.trim() === '' || normalizeCurrency(text) !== null;
}
