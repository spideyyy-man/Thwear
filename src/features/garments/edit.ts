/**
 * Pure edit-diff logic for the garment detail screen. No DB, no RN — unit-tested directly.
 *
 * Only fields the user actually changed are written, so legacy rows (missing colour/category, odd
 * whitespace) stay exactly as stored unless that specific field is edited.
 */
import type { ValidationResult } from '../outfits/validation';
import type { GarmentAttributes } from './repository';
import type { Garment, GarmentUpdate } from './types';
import {
  PRICE_HELP,
  centsToPriceText,
  isIsoDate,
  isValidCurrencyText,
  normalizeCurrency,
  parsePriceToCents,
} from './money';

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
  size: string;
  pattern: string;
  store: string;
  care: string;
  /** 'YYYY-MM-DD' or '' when unset. */
  purchaseDate: string;
  /** Typed as text ("49.99") so a partially-typed value is never lost. */
  purchasePrice: string;
  /** ISO 4217 code or ''. */
  currency: string;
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
    size: attrs.size ?? '',
    pattern: attrs.pattern ?? '',
    store: attrs.store ?? '',
    care: attrs.care ?? '',
    purchaseDate: g.purchase_date ?? '',
    purchasePrice: centsToPriceText(g.purchase_price_cents, g.purchase_currency),
    currency: g.purchase_currency ?? '',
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
  if (edited.size !== initial.size) attrs.size = edited.size.trim();
  if (edited.pattern !== initial.pattern) attrs.pattern = edited.pattern.trim();
  if (edited.store !== initial.store) attrs.store = edited.store.trim();
  if (edited.care !== initial.care) attrs.care = edited.care.trim();

  if (edited.purchaseDate !== initial.purchaseDate) {
    const day = edited.purchaseDate.trim();
    patch.purchase_date = day || null;
  }
  if (edited.purchasePrice !== initial.purchasePrice) {
    const cents = parsePriceToCents(edited.purchasePrice, edited.currency);
    // An invalid value is reported by validateGarmentEdit before this patch is ever applied; store
    // nothing rather than a half-typed number.
    patch.purchase_price_cents = typeof cents === 'number' ? cents : null;
  }
  if (edited.currency !== initial.currency) {
    patch.purchase_currency = normalizeCurrency(edited.currency);
  }
  return { patch, attrs };
}

/**
 * Edit validation checks only what changed: a legacy garment missing colour/category stays editable,
 * but a colour or category that is being changed cannot be cleared. Purchase fields are optional,
 * and when typed they must be valid.
 */
export function validateGarmentEdit(changes: GarmentEditChanges, form: GarmentEditForm): ValidationResult {
  const errors: string[] = [];
  if ('class_id' in changes.patch && changes.patch.class_id == null) errors.push('Choose a category.');
  if ('color' in changes.patch && changes.patch.color == null) errors.push('Choose a colour.');
  if ('purchase_date' in changes.patch && form.purchaseDate.trim() && !isIsoDate(form.purchaseDate)) {
    errors.push('Enter the purchase date as YYYY-MM-DD.');
  }
  // A new currency can rule out the decimals of a price that was fine before.
  if (('purchase_price_cents' in changes.patch || 'purchase_currency' in changes.patch) && parsePriceToCents(form.purchasePrice, form.currency) === 'invalid') {
    errors.push(PRICE_HELP);
  }
  if ('purchase_currency' in changes.patch && !isValidCurrencyText(form.currency)) {
    errors.push('Enter the currency as a three-letter code, e.g. USD.');
  }
  return { ok: errors.length === 0, errors };
}
