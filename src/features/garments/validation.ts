/** Pure create-time garment validation. No DB, no RN — unit-tested directly. Edits use validateGarmentEdit (edit.ts). */
import type { ValidationResult } from '../outfits/validation';

export interface GarmentDraft {
  color: string;
  classId: number | null;
  hasPhoto: boolean;
}

/** Minimum to catalogue a NEW garment: photo, colour, category. Everything else is optional. */
export function validateGarment(draft: GarmentDraft): ValidationResult {
  const errors: string[] = [];
  if (!draft.hasPhoto) errors.push('Add a photo.');
  if (draft.classId == null) errors.push('Choose a category.');
  if (draft.color.trim().length === 0) errors.push('Choose a colour.');
  return { ok: errors.length === 0, errors };
}
