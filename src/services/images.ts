// SDK 58 moved the functional file API (copyAsync/getInfoAsync/documentDirectory/…) to the
// `/legacy` subpath; the package root is now the new Paths/File class API. Using legacy keeps
// this storage layer unchanged and fully supported.
import * as FileSystem from 'expo-file-system/legacy';

/**
 * Local image storage. Original photos live under documentDirectory/wardrobe/originals and are never
 * mutated; future processed garment cut-outs get their own folder. Only PATHS are stored in SQLite.
 */
const ROOT = (FileSystem.documentDirectory ?? '') + 'wardrobe/';
const ORIGINALS = ROOT + 'originals/';
const PROCESSED = ROOT + 'processed/';

function extensionOf(uri: string): string {
  const m = /\.(jpg|jpeg|png|heic|webp)(?:\?|$)/i.exec(uri);
  return m && m[1] ? '.' + m[1].toLowerCase() : '.jpg';
}

export const ImageService = {
  originalsDir: ORIGINALS,
  processedDir: PROCESSED,

  async ensureDirs(): Promise<void> {
    for (const dir of [ORIGINALS, PROCESSED]) {
      const info = await FileSystem.getInfoAsync(dir);
      if (!info.exists) {
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      }
    }
  },

  /** Copy a picked/captured image into permanent local storage. Returns stored path + size. */
  async saveOriginal(uri: string, id: string): Promise<{ path: string; bytes: number | null }> {
    const dest = ORIGINALS + id + extensionOf(uri);
    await FileSystem.copyAsync({ from: uri, to: dest });
    const info = await FileSystem.getInfoAsync(dest);
    return { path: dest, bytes: info.exists && 'size' in info ? (info.size as number) : null };
  },

  /**
   * Best-effort deletion of a stored original. Used to clean up an orphaned copy when the database
   * writes for that photo fail or are rolled back, so a failed import never leaves a stray file on
   * disk. Never throws — cleanup failures must not mask the original import error.
   */
  async deleteFile(path: string): Promise<void> {
    try {
      await FileSystem.deleteAsync(path, { idempotent: true });
    } catch {
      // swallow: this is best-effort recovery, not a user-facing operation
    }
  },

  async totalOriginalBytes(): Promise<number> {
    const info = await FileSystem.getInfoAsync(ORIGINALS);
    if (!info.exists) return 0;
    const names = await FileSystem.readDirectoryAsync(ORIGINALS);
    let total = 0;
    for (const n of names) {
      const fi = await FileSystem.getInfoAsync(ORIGINALS + n);
      if (fi.exists && 'size' in fi) total += fi.size as number;
    }
    return total;
  },
};
