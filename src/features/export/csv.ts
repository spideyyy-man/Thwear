/**
 * RFC 4180 CSV writing. Pure text — no platform APIs — so it is unit-tested directly.
 *
 * A field is quoted when it contains a comma, a double quote, a carriage return or a line feed,
 * and also when it begins or ends with whitespace, so a spreadsheet cannot silently trim it.
 * Embedded quotes are doubled. Records end with CRLF, which Excel, Numbers and Sheets all read.
 * Values are written as stored, with one exception: text a spreadsheet would run as a formula
 * (starting = + - @, tab or return) gets a leading apostrophe.
 */

const NEEDS_QUOTES = /[",\r\n]/;

/** One cell, ready to be joined with a comma. Null and undefined become an empty cell. */
export function csvField(value: string | number | null | undefined): string {
  if (value == null) return '';
  const raw = String(value);
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (!NEEDS_QUOTES.test(text) && text.trim() === text) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/** A whole document: a header row, the data rows, and a trailing CRLF. */
export function csvDocument(
  header: readonly string[],
  rows: readonly (readonly (string | number | null | undefined)[])[],
): string {
  const lines = [header.map(csvField).join(',')];
  for (const row of rows) lines.push(row.map(csvField).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
