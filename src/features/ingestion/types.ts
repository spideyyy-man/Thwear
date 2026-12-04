import type { DetectionStatus } from '../../detection/types';

export type IngestionSource = 'camera' | 'gallery';

export interface IngestionRecord {
  id: string;
  image_id: string;
  source: IngestionSource;
  original_path: string;
  content_hash: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  detection_provider: string;
  detection_status: DetectionStatus;
  note: string | null;
  created_at: string;
}

export interface IngestionListItem extends IngestionRecord {
  garment_count: number;
}

export interface NewIngestionRecord {
  id: string;
  image_id: string;
  source: IngestionSource;
  original_path: string;
  content_hash: string;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  detection_provider: string;
  detection_status: DetectionStatus;
  note?: string | null;
  created_at: string;
}
