/**
 * A packing list is typed text, not a form state: the screen keeps strings so a half-typed date is
 * never lost, and this turns them into the columns the database stores.
 */
import { isIsoDate } from '../garments/money';

export const PACKING_NAME_MAX = 60;
export const PACKING_NOTE_MAX = 200;

export interface PackingListInput {
  name: string;
  /** 'YYYY-MM-DD' or '' when unset. */
  start_date: string;
  /** 'YYYY-MM-DD' or '' when unset. */
  end_date: string;
  note: string;
}

export interface PackingListFields {
  name: string;
  start_date: string | null;
  end_date: string | null;
  note: string | null;
}

export function validatePackingList(
  input: PackingListInput,
): { ok: true; value: PackingListFields } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const name = input.name.trim();
  const start = input.start_date.trim();
  const end = input.end_date.trim();
  const note = input.note.trim();

  if (!name) errors.push('Give the list a name.');
  if (name.length > PACKING_NAME_MAX) errors.push(`Keep the name to ${PACKING_NAME_MAX} characters.`);
  if (start && !isIsoDate(start)) errors.push('Enter the first day as YYYY-MM-DD.');
  if (end && !isIsoDate(end)) errors.push('Enter the last day as YYYY-MM-DD.');
  // ISO days compare correctly as text, so no parsing is needed to order them.
  if (start && end && isIsoDate(start) && isIsoDate(end) && end < start) {
    errors.push('The last day cannot be before the first.');
  }
  if (note.length > PACKING_NOTE_MAX) errors.push(`Keep the note to ${PACKING_NOTE_MAX} characters.`);

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: { name, start_date: start || null, end_date: end || null, note: note || null },
  };
}
