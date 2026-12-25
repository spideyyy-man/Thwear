import type { SQLiteDB } from '../db/port';
import { removeUnusedPhotos } from '../features/ingestion/unusedPhotos';
import { ImageService } from './images';

/**
 * Removes photo files left behind when the app was closed part-way through a delete, import or restore.
 * Await it at startup BEFORE any screen shows: a delete whose Undo is still on offer has files no row names.
 * Housekeeping only, so it never throws.
 */
export async function cleanUpPhotos(db: SQLiteDB): Promise<void> {
  try {
    await removeUnusedPhotos(db, ImageService, Date.now());
  } catch (e) {
    console.warn('Could not clean up unused photos', e);
  }
}
