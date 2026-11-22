/** Pure garment validation. No DB, no RN — unit-tested directly. Name and everything else are optional. */
import type { ValidationResult } from '../outfits/validation';

export interface GarmentDraft {
  color: string;
  classId: number | null;
  hasPhoto: boolean;
}

/**
 * Minimum to catalogue a garment: photo, colour, category. `requirePhoto` is off on the edit screen,
 * which cannot change the photo, so older photo-less garments stay editable.
 */
export function validateGarment(draft: GarmentDraft, { requirePhoto = true } = {}): ValidationResult {
  const errors: string[] = [];
  if (requirePhoto && !draft.hasPhoto) errors.push('Add a photo.');
  if (draft.classId == null) errors.push('Choose a category.');
  if (draft.color.trim().length === 0) errors.push('Choose a colour.');
  return { ok: errors.length === 0, errors };
}
