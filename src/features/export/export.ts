/**
 * CSV shapes for the two exports: the closet and the wear log. Pure — input rows in, text out —
 * so the columns, ordering and money formatting are unit-tested without a database or a device.
 */
import { centsToPriceText, costPerWearCents } from '../garments/money';
import { csvDocument } from './csv';

export interface GarmentExportRow {
  id: string;
  /** What the UI calls it: the given name, otherwise colour + category. */
  name: string;
  category: string;
  color: string | null;
  brand: string | null;
  material: string | null;
  season: string | null;
  /** Local calendar day 'YYYY-MM-DD', or null when unknown. */
  purchaseDate: string | null;
  /** Integer cents; rendered as a decimal with two places. */
  priceCents: number | null;
  currency: string | null;
  wears: number;
  favorite: boolean;
  available: boolean;
  inLaundry: boolean;
  notes: string | null;
  createdAt: string;
  size?: string | null;
  store?: string | null;
  care?: string | null;
  pattern?: string | null;
  /** Why it left the wardrobe; empty while owned. */
  retired?: string | null;
}

export interface WearExportRow {
  /** Local calendar day 'YYYY-MM-DD'. */
  date: string;
  outfitName: string;
  /** Garment labels in a stable order, joined with '; '. */
  garments: string[];
  note: string | null;
}

export const GARMENT_HEADER = [
  'id',
  'name',
  'category',
  'color',
  'brand',
  'material',
  'season',
  'purchase_date',
  'price',
  'currency',
  'wears',
  'cost_per_wear',
  'favorite',
  'available',
  'in_laundry',
  'notes',
  'created_at',
  'size',
  'store',
  'care',
  'pattern',
  'retired',
] as const;

export const WEAR_HEADER = ['date', 'outfit', 'garments', 'note'] as const;

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/** Cents to a decimal string, or empty when the price is unknown — never a bare 0. */
const money = (cents: number | null) => (cents == null ? '' : centsToPriceText(cents));

/**
 * The closet as a spreadsheet. One row per garment, category first so it sorts the way the closet
 * groups; cost per wear is empty unless the garment is priced and has been worn at least once,
 * matching what the garment screen shows.
 */
export function garmentsCsv(rows: readonly GarmentExportRow[]): string {
  return csvDocument(
    GARMENT_HEADER,
    rows.map((g) => [
      g.id,
      g.name,
      g.category,
      g.color,
      g.brand,
      g.material,
      g.season,
      g.purchaseDate,
      money(g.priceCents),
      g.currency,
      g.wears,
      money(costPerWearCents(g.priceCents, g.wears)),
      yesNo(g.favorite),
      yesNo(g.available),
      yesNo(g.inLaundry),
      g.notes,
      g.createdAt,
      g.size ?? null,
      g.store ?? null,
      g.care ?? null,
      g.pattern ?? null,
      g.retired ?? null,
    ]),
  );
}

/** The wear log as a spreadsheet, newest day first, the clothes on each day joined in one cell. */
export function wearsCsv(rows: readonly WearExportRow[]): string {
  return csvDocument(
    WEAR_HEADER,
    rows.map((w) => [w.date, w.outfitName, w.garments.join('; '), w.note]),
  );
}
