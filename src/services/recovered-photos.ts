import * as ImagePicker from 'expo-image-picker';
import { pushCapturedPhotos } from '../features/ingestion/cameraBuffer';

/**
 * Android may close the app while the system camera or photo picker is open. The photo is then handed
 * over on the next start. Queues it for Add photos and returns how many there were.
 */
export async function recoverPhotos(): Promise<number> {
  const result = await ImagePicker.getPendingResultAsync().catch(() => null);
  if (!result || !('assets' in result) || !result.assets) return 0;
  // The result does not say whether it came from the camera or the picker.
  pushCapturedPhotos(result.assets.map((a) => ({ uri: a.uri, width: a.width ?? null, height: a.height ?? null, source: 'gallery' })));
  return result.assets.length;
}
