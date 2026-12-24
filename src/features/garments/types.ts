export interface Garment {
  id: string;
  class_id: number | null;
  /** Optional user label; '' when unnamed (column is NOT NULL). Display via garmentLabel(). */
  name: string;
  color: string | null;
  notes: string | null;
  image_path: string | null;
  ingestion_id: string | null;
  /** Bytes of the original photo this garment owns on disk; NULL when it references an import original. */
  bytes: number | null;
  available: number; // 1 | 0
  favorite: number; // 1 | 0
  in_laundry: number; // 1 | 0; always unavailable while 1
  /** ISO timestamp of when it went into the wash; null when it is not in laundry. */
  laundry_since: string | null;
  /** Local calendar day the garment was bought, 'YYYY-MM-DD'; null when unknown. */
  purchase_date: string | null;
  /** Purchase price in minor units (cents); null when unknown. */
  purchase_price_cents: number | null;
  /** ISO 4217 code the price is in, e.g. 'USD'; null when unknown. */
  purchase_currency: string | null;
  created_at: string;
  updated_at: string;
  /** ISO timestamp of when it left the wardrobe; null while it is still owned. */
  retired_at: string | null;
  retired_reason: RetireReason | null;
}

export const RETIRE_REASONS = ['Sold', 'Donated', 'Discarded'] as const;
export type RetireReason = (typeof RETIRE_REASONS)[number];

export interface NewGarment {
  id: string;
  class_id?: number | null;
  name?: string;
  color?: string | null;
  notes?: string | null;
  image_path?: string | null;
  ingestion_id?: string | null;
  bytes?: number | null;
  available?: number;
  purchase_date?: string | null;
  purchase_price_cents?: number | null;
  purchase_currency?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GarmentUpdate {
  class_id?: number | null;
  name?: string;
  color?: string | null;
  notes?: string | null;
  image_path?: string | null;
  available?: number;
  in_laundry?: number;
  purchase_date?: string | null;
  purchase_price_cents?: number | null;
  purchase_currency?: string | null;
}

export interface MacroCount {
  macro_category_id: number | null;
  parent_category: string | null;
  n: number;
}

export type GarmentSort = 'recent' | 'oldest' | 'name' | 'category' | 'most-worn' | 'least-worn' | 'cost-per-wear' | 'price';

export interface GarmentQuery {
  /** Free text matched against name, colour and class name. */
  search?: string;
  /** Macro category id, or null/undefined for all categories. */
  macroId?: number | null;
  /** When true, only garments flagged available are returned. */
  availableOnly?: boolean;
  favoritesOnly?: boolean;
  laundryOnly?: boolean;
  /** Exact colour / brand / material / season, case-insensitive. */
  color?: string | null;
  brand?: string | null;
  material?: string | null;
  season?: string | null;
  size?: string | null;
  /** When true, only garments that left the wardrobe; otherwise only the ones still owned. */
  retired?: boolean;
  /** When true, only garments with no wear recorded. */
  neverWorn?: boolean;
  /** Local day 'YYYY-MM-DD'; only garments not worn on or after it (never worn counts). */
  notWornSince?: string | null;
  sort?: GarmentSort;
  limit?: number;
  offset?: number;
}
