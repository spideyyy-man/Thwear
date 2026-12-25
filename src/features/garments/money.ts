/**
 * Pure money and calendar-day helpers for garment purchase fields. No DB, no RN — unit-tested
 * directly. Prices are kept as integer minor units (cents) everywhere so money never becomes a
 * float; conversion happens only at the text-input boundary.
 */

/** Largest accepted price, in cents (10 trillion). Guards against overflow and typos. */
const MAX_CENTS = 1_000_000_000_000_000;

/** ISO 4217 currencies without a smaller unit. They are still stored times 100, like every price. */
const WHOLE_ONLY = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF'.split(' '));
const wholeOnly = (currency: string | null) => WHOLE_ONLY.has(normalizeCurrency(currency ?? '') ?? '');

/** What to tell someone whose price could not be read. */
export const PRICE_HELP = 'Write the price like 1299 or 49.99. Currencies such as JPY take whole numbers only.';

/** The mark this phone's region puts between thousands: "," in 1,234,567. */
const regionMark = () => (1234567).toLocaleString().replace(/\d/g, '')[0] ?? '';

/**
 * Parse a typed price into integer cents. Accepts "49.99", "49,99", and grouped amounts such as
 * "1,299.00", "1.299,00", "1 299" and "1,29,999".
 * "1,299" on its own means a thousand in one region and just over one in another, so it is read only
 * when the comma is this region's thousands mark. Anything unclear is 'invalid', never a guess.
 * Returns null for an empty field (meaning "clear it").
 */
export function parsePriceToCents(text: string, currency: string | null = null, thousands = regionMark()): number | null | 'invalid' {
  const typed = text.trim().replace(/[\s'’]/g, ' ');
  if (!typed) return null;
  // The last "." or "," starts the decimals only when one or two digits follow it.
  const match = /^(\d[\d ,.]*?)(?:([.,])(\d{1,2}))?$/.exec(typed);
  if (!match) return 'invalid';
  const [, whole = '', point, fraction = ''] = match;
  const mark = /[ ,.]/.exec(whole)?.[0];
  if (mark) {
    const groups = whole.split(mark);
    const grouped = /^[1-9]\d{0,2}(_\d{3})+$|^[1-9]\d?(_\d{2})+_\d{3}$/.test(groups.join('_'));
    const clear = point != null || groups.length > 2 || mark === ' ' || mark === thousands;
    if (!grouped || mark === point || !clear) return 'invalid';
  }
  if (Number(fraction) > 0 && wholeOnly(currency)) return 'invalid';
  const cents = Number(whole.replace(/\D/g, '')) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return 'invalid';
  return cents;
}

/** Render stored cents back into the editable text form ("49.99"). Empty when unset. */
export function centsToPriceText(cents: number | null, currency: string | null = null): string {
  if (cents == null) return '';
  return (cents / 100).toFixed(wholeOnly(currency) && cents % 100 === 0 ? 0 : 2);
}

/** Human-readable price in this region's number style, e.g. "1,299.00 USD". Null when unknown. */
export function formatMoney(cents: number | null, currency: string | null): string | null {
  if (cents == null) return null;
  const digits = wholeOnly(currency) ? 0 : 2;
  const amount = (cents / 100).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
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
