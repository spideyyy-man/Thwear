/**
 * Canonical garment taxonomy (source of truth: research/phase3-taxonomy-spec/canonical_categories.json).
 * The seed JSON is DERIVED from that file and bundled read-only; the original is never modified.
 * 7 macro categories, 66 classes, 3 special outcomes (900 other / 901 unknown / 902 not_visible).
 */
import seed from './taxonomy.seed.json';
import type { SQLiteDB } from '../db/port';

export interface MacroCategory {
  id: number;
  name: string;
  definition: string;
}
export interface GarmentClass {
  id: number;
  macro_category_id: number | null;
  parent_category: string;
  name: string;
  scope: string;
}

export const MACRO_CATEGORIES: MacroCategory[] = seed.macro_categories as MacroCategory[];
export const GARMENT_CLASSES: GarmentClass[] = seed.classes as GarmentClass[];
export const SPECIAL_OUTCOMES: GarmentClass[] = seed.special_outcomes as GarmentClass[];
export const ALL_CLASSES: GarmentClass[] = [...GARMENT_CLASSES, ...SPECIAL_OUTCOMES];

/** Human label, e.g. "t_shirt" -> "T Shirt". */
export function prettyName(name: string): string {
  return name
    .split('_')
    .map((w) => (w.length ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function classById(id: number): GarmentClass | undefined {
  return ALL_CLASSES.find((c) => c.id === id);
}

export function classesForMacro(macroId: number): GarmentClass[] {
  return GARMENT_CLASSES.filter((c) => c.macro_category_id === macroId);
}

/** Idempotently seed the taxonomy tables. Safe to run on every launch. */
export async function seedTaxonomy(db: SQLiteDB): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (const m of MACRO_CATEGORIES) {
      await db.runAsync(
        'INSERT OR IGNORE INTO macro_categories (id, name, definition) VALUES (?, ?, ?)',
        [m.id, m.name, m.definition ?? null],
      );
    }
    for (const c of ALL_CLASSES) {
      await db.runAsync(
        'INSERT OR IGNORE INTO garment_classes (id, macro_category_id, parent_category, name, scope) VALUES (?, ?, ?, ?, ?)',
        [c.id, c.macro_category_id ?? null, c.parent_category, c.name, c.scope ?? null],
      );
    }
  });
}
