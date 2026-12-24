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

// Names whose word-by-word capitalisation reads wrong.
const LABELS: Record<string, string> = {
  t_shirt: 'T-shirt',
  blouse_top: 'Blouse / top',
  tank_camisole: 'Tank / camisole',
  sweater_pullover: 'Sweater',
  sweatshirt_hoodie: 'Sweatshirt / hoodie',
  trousers_formal: 'Formal trousers',
  joggers_trackpants: 'Joggers',
  coat_overcoat: 'Coat',
  puffer_winter_coat: 'Puffer jacket',
  waistcoat_vest: 'Waistcoat / vest',
  blouse_choli: 'Blouse / choli',
  salwar_kameez: 'Salwar kameez',
  lehenga_choli: 'Lehenga choli',
  sharara_gharara: 'Sharara / gharara',
  slippers_flipflops: 'Slippers / flip-flops',
  wallet_clutch: 'Wallet / clutch',
  cap_hat: 'Cap / hat',
  headwear_ethnic: 'Ethnic headwear',
  scarf_stole: 'Scarf / stole',
};

/** Human label, e.g. "t_shirt" -> "T-shirt". */
export function prettyName(name: string): string {
  const label = LABELS[name];
  if (label) return label;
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
