import type { Garment } from '../garments/types';

export interface Outfit {
  id: string;
  name: string;
  notes: string | null;
  occasion: string | null;
  created_at: string;
  updated_at: string;
}

export interface OutfitWithGarments extends Outfit {
  garments: Garment[];
}

export interface NewOutfit {
  id: string;
  name: string;
  notes?: string | null;
  occasion?: string | null;
  created_at: string;
  updated_at: string;
}
