/** Pure outfit validation. No DB, no RN — unit-tested directly. */
export interface OutfitDraft {
  name: string;
  garmentIds: string[];
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

export const OUTFIT_NAME_MAX = 60;

/** Suggested occasion tags for an outfit. Optional — an outfit can have no occasion. */
export const OCCASIONS = ['Casual', 'Work', 'Formal', 'Sport', 'Party', 'Travel', 'Loungewear'] as const;

export function validateOutfit(draft: OutfitDraft): ValidationResult {
  const errors: string[] = [];
  const name = draft.name?.trim() ?? '';
  if (name.length === 0) errors.push('Outfit name is required.');
  if (name.length > OUTFIT_NAME_MAX) errors.push(`Name must be ${OUTFIT_NAME_MAX} characters or fewer.`);

  const unique = new Set(draft.garmentIds);
  if (draft.garmentIds.length < 2) errors.push('An outfit needs at least 2 garments.');
  if (unique.size !== draft.garmentIds.length) errors.push('The same garment was added more than once.');

  return { ok: errors.length === 0, errors };
}
