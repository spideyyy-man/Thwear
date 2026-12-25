import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import type { SQLiteDB } from '../db/port';
import { pushCapturedPhotos, type CapturedPhoto } from '../features/ingestion/cameraBuffer';
import { dropShots, keepShots, pendingShots } from '../features/ingestion/pendingShots';

let offered = false;

/**
 * Android may close the app while the system camera or photo picker is open, or before accepted shots are
 * imported. Queues those photos for Add photos and returns how many there were. The saved list is read once
 * per start: later on it also names photos that are on screen already.
 */
export async function recoverPhotos(db: SQLiteDB): Promise<number> {
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  // The result does not say whether it came from the camera or the picker.
  const late: CapturedPhoto[] =
    result && 'assets' in result && result.assets
      ? result.assets.map((a) => ({ uri: a.uri, width: a.width ?? null, height: a.height ?? null, source: 'gallery' }))
      : [];
  let waiting = late;
  try {
    await keepShots(db, late); // Android hands them over only once
    if (!offered) {
      offered = true;
      const found: CapturedPhoto[] = [];
      const gone: string[] = []; // imported just before the app closed, or cleared by Android
      for (const shot of await pendingShots(db)) {
        if ((await FileSystem.getInfoAsync(shot.uri)).exists) found.push(shot);
        else gone.push(shot.uri);
      }
      waiting = found;
      await dropShots(db, gone);
    }
  } catch (e) {
    console.warn('Could not read the list of unfinished photos', e);
  }
  pushCapturedPhotos(waiting);
  return waiting.length;
}
