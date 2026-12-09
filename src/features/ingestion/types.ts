export type IngestionSource = 'camera' | 'gallery';

/**
 * Legacy columns. Migration v1 created `detection_provider` and `detection_status` as NOT NULL, and
 * shipped backups contain them, so the columns stay. Detection is no longer part of the product:
 * every import is manual, and the UI never reads these values. New rows simply record the constants
 * below so old schemas and backups remain valid without a destructive migration.
 */
export const LEGACY_INGESTION_PROVIDER = 'manual';
export const LEGACY_INGESTION_STATUS = 'manual';

export interface IngestionRecord {
  id: string;
  image_id: string;
  source: IngestionSource;
  original_path: string;
  content_hash: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  /** Legacy, unused. Always {@link LEGACY_INGESTION_PROVIDER} for rows this build writes. */
  detection_provider: string;
  /** Legacy, unused. Always {@link LEGACY_INGESTION_STATUS} for rows this build writes. */
  detection_status: string;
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
  /** Legacy, unused; omit unless replaying a historical record. */
  detection_provider?: string;
  /** Legacy, unused; omit unless replaying a historical record. */
  detection_status?: string;
  note?: string | null;
  created_at: string;
}
