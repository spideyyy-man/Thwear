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
  created_at: string;
  updated_at: string;
}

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
}

export interface MacroCount {
  macro_category_id: number | null;
  parent_category: string | null;
  n: number;
}

export type GarmentSort = 'recent' | 'name' | 'category';

export interface GarmentQuery {
  /** Free text matched against name, colour and class name. */
  search?: string;
  /** Macro category id, or null/undefined for all categories. */
  macroId?: number | null;
  /** When true, only garments flagged available are returned. */
  availableOnly?: boolean;
  favoritesOnly?: boolean;
  laundryOnly?: boolean;
  /** Exact colour / brand, case-insensitive. */
  color?: string | null;
  brand?: string | null;
  sort?: GarmentSort;
  limit?: number;
  offset?: number;
}
