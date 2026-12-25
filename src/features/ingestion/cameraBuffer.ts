import type { IngestionSource } from './types';

/**
 * A tiny module-level hand-off between the full-screen camera screen and the
 * ingest review grid. The camera screen captures photos into this buffer and
 * navigates back; the ingest screen drains it on focus and appends the shots to
 * its review grid. Keeping it out of navigation params avoids serialising many
 * file URIs through the router and keeps the two screens decoupled. Photos recovered after Android
 * closed the app (services/recovered-photos.ts) arrive the same way.
 */
export interface CapturedPhoto {
  uri: string;
  width: number | null;
  height: number | null;
  source: IngestionSource;
}

let buffer: CapturedPhoto[] = [];

export function pushCapturedPhotos(photos: CapturedPhoto[]): void {
  if (photos.length === 0) return;
  buffer = [...buffer, ...photos];
}

/** Returns everything captured since the last drain and empties the buffer. */
export function drainCapturedPhotos(): CapturedPhoto[] {
  const out = buffer;
  buffer = [];
  return out;
}

export function clearCapturedPhotos(): void {
  buffer = [];
}

export function pendingCaptureCount(): number {
  return buffer.length;
}
