/**
 * Pure edit-diff logic for the garment detail screen. No DB, no RN — unit-tested directly.
 *
 * Only fields the user actually changed are written, so legacy rows (missing colour/category, odd
 * whitespace) stay exactly as stored unless that specific field is edited.
 */
import type { ValidationResult } from '../outfits/validation';
import type { GarmentAttributes } from './repository';
import type { Garment, GarmentUpdate } from './types';

/** The editable form state, as the screen holds it (text inputs are strings). */
export interface GarmentEditForm {
  name: string;
  classId: number | null;
  color: string;
  notes: string;
  available: boolean;
  laundry: boolean;
  brand: string;
  material: string;
  season: string;
}

export interface GarmentEditChanges {
  patch: GarmentUpdate;
  /** Only the attributes that changed, so untouched ones survive. */
  attrs: GarmentAttributes;
}

export function garmentEditForm(g: Garment, attrs: GarmentAttributes): GarmentEditForm {
  return {
    name: g.name,
    classId: g.class_id,
    color: g.color ?? '',
    notes: g.notes ?? '',
    available: g.available === 1,
    laundry: g.in_laundry === 1,
    brand: attrs.brand ?? '',
    material: attrs.material ?? '',
    season: attrs.season ?? '',
  };
}

/** Diff the edited form against the form as loaded; untouched fields are left out entirely. */
export function garmentEditChanges(initial: GarmentEditForm, edited: GarmentEditForm): GarmentEditChanges {
  const patch: GarmentUpdate = {};
  const attrs: GarmentAttributes = {};
  if (edited.name !== initial.name) patch.name = edited.name.trim();
  if (edited.classId !== initial.classId) patch.class_id = edited.classId;
  if (edited.color !== initial.color) patch.color = edited.color.trim() || null;
  if (edited.notes !== initial.notes) patch.notes = edited.notes.trim() || null;
  if (edited.available !== initial.available) patch.available = edited.available ? 1 : 0;
  if (edited.laundry !== initial.laundry) patch.in_laundry = edited.laundry ? 1 : 0;
  if (edited.brand !== initial.brand) attrs.brand = edited.brand.trim();
  if (edited.material !== initial.material) attrs.material = edited.material.trim();
  if (edited.season !== initial.season) attrs.season = edited.season.trim();
  return { patch, attrs };
}

/**
 * Edit validation checks only what changed: a legacy garment missing colour/category stays editable,
 * but a colour or category that is being changed cannot be cleared.
 */
export function validateGarmentEdit(changes: GarmentEditChanges): ValidationResult {
  const errors: string[] = [];
  if ('class_id' in changes.patch && changes.patch.class_id == null) errors.push('Choose a category.');
  if ('color' in changes.patch && changes.patch.color == null) errors.push('Choose a colour.');
  return { ok: errors.length === 0, errors };
}
