export interface Garment {
  id: string;
  class_id: number | null;
  name: string;
  color: string | null;
  notes: string | null;
  image_path: string | null;
  ingestion_id: string | null;
  available: number; // 1 | 0
  created_at: string;
  updated_at: string;
}

export interface NewGarment {
  id: string;
  class_id?: number | null;
  name: string;
  color?: string | null;
  notes?: string | null;
  image_path?: string | null;
  ingestion_id?: string | null;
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
}

export interface MacroCount {
  macro_category_id: number | null;
  parent_category: string | null;
  n: number;
}
