import type { Garment } from '../garments/types';

export interface Outfit {
  id: string;
  name: string;
  notes: string | null;
  occasion: string | null;
  /** Local photo of the finished outfit, or null. */
  image_path: string | null;
  /** When it was archived, or null while it is in the list. */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface OutfitWithGarments extends Outfit {
  garments: Garment[];
}

export type OutfitSort = 'updated' | 'created' | 'worn';

export interface OutfitSummary extends Outfit {
  /** Latest local day it was worn, or null. */
  last_worn: string | null;
  garment_count: number;
  /** Up to five garments in outfit order, for thumbnails. */
  garments: { id: string; image_path: string | null; class_id: number | null }[];
}

export interface NewOutfit {
  id: string;
  name: string;
  notes?: string | null;
  occasion?: string | null;
  image_path?: string | null;
  created_at: string;
  updated_at: string;
}
