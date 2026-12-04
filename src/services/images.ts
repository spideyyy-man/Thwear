// SDK 58 moved the functional file API (copyAsync/getInfoAsync/documentDirectory/…) to the
// `/legacy` subpath; the package root is now the new Paths/File class API. Using legacy keeps
// this storage layer unchanged and fully supported.
import * as FileSystem from 'expo-file-system/legacy';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { serialQueue } from '../db/serialize';
import { cropRect, type Trim } from '../features/garments/crop';

/**
 * Local image storage. Original photos live under documentDirectory/wardrobe/originals and are never
 * mutated; future processed garment cut-outs get their own folder. Only PATHS are stored in SQLite.
 */
const ROOT = (FileSystem.documentDirectory ?? '') + 'wardrobe/';
const ORIGINALS = ROOT + 'originals/';
const PROCESSED = ROOT + 'processed/';
// Small copies for grids. In the cache folder: disposable, never backed up.
const THUMBS = (FileSystem.cacheDirectory ?? '') + 'thumbs/';
const THUMB_WIDTH = 360;
const oneAtATime = serialQueue();
// Photo file names are unique (new ids per save), so the path identifies the content.
const thumbPath = (path: string) => THUMBS + path.replace(/[^a-zA-Z0-9]/g, '_').slice(-120) + '.jpg';

function extensionOf(uri: string): string {
  const m = /\.(jpg|jpeg|png|heic|webp)(?:\?|$)/i.exec(uri);
  return m && m[1] ? '.' + m[1].toLowerCase() : '.jpg';
}

export const ImageService = {
  /** Path of a small copy of a stored photo, made on first use. Made one by one to spare memory. */
  thumbnail(path: string): Promise<string> {
    const dest = thumbPath(path);
    return oneAtATime(async () => {
      if ((await FileSystem.getInfoAsync(dest)).exists) return dest;
      const rendered = await ImageManipulator.manipulate(path).resize({ width: THUMB_WIDTH }).renderAsync();
      const result = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
      await FileSystem.makeDirectoryAsync(THUMBS, { intermediates: true });
      await FileSystem.moveAsync({ from: result.uri, to: dest });
      return dest;
    });
  },

  root: ROOT,
  originalsDir: ORIGINALS,
  processedDir: PROCESSED,

  /** Names directly under the photo root; empty before the first photo. */
  async list(): Promise<string[]> {
    const info = await FileSystem.getInfoAsync(ROOT);
    return info.exists ? FileSystem.readDirectoryAsync(ROOT) : [];
  },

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

  /** Write a cropped copy beside the originals. The source file is left untouched. */
  async crop(path: string, trim: Trim, id: string): Promise<{ path: string; bytes: number | null }> {
    const full = await ImageManipulator.manipulate(path).renderAsync();
    const rendered = await ImageManipulator.manipulate(path).crop(cropRect(full.width, full.height, trim)).renderAsync();
    const result = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
    await this.ensureDirs();
    return this.saveOriginal(result.uri, id);
  },

  /** Remove every stored photo. Unlike deleteFile, a failure is reported: the user asked for erasure. */
  async deleteAll(): Promise<void> {
    await FileSystem.deleteAsync(ROOT, { idempotent: true });
    await FileSystem.deleteAsync(THUMBS, { idempotent: true });
    await this.ensureDirs();
  },

  /** Write a rotated copy beside the originals. The source file is left untouched. */
  async rotate(path: string, id: string): Promise<{ path: string; bytes: number | null }> {
    const rendered = await ImageManipulator.manipulate(path).rotate(90).renderAsync();
    const result = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
    await this.ensureDirs();
    return this.saveOriginal(result.uri, id);
  },

  /**
   * Best-effort deletion of a stored original. Used to clean up an orphaned copy when the database
   * writes for that photo fail or are rolled back, so a failed import never leaves a stray file on
   * disk. Never throws — cleanup failures must not mask the original import error.
   */
  async deleteFile(path: string): Promise<void> {
    try {
      await FileSystem.deleteAsync(path, { idempotent: true });
      // A deleted photo must not live on as a thumbnail.
      await FileSystem.deleteAsync(thumbPath(path), { idempotent: true });
    } catch {
      // swallow: this is best-effort recovery, not a user-facing operation
    }
  },
};
