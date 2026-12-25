// SDK 58 moved the functional file API (copyAsync/getInfoAsync/documentDirectory/…) to the
// `/legacy` subpath; the package root is now the new Paths/File class API. Using legacy keeps
// this storage layer unchanged and fully supported.
import * as FileSystem from 'expo-file-system/legacy';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { serialQueue } from '../db/serialize';
import { cropRect, type Trim } from '../features/garments/crop';
import { isInside } from '../features/ingestion/service';

/**
 * Local image storage. Original photos live under documentDirectory/wardrobe/originals and are never
 * mutated; future processed garment cut-outs get their own folder. Only PATHS are stored in SQLite.
 */
const ROOT = (FileSystem.documentDirectory ?? '') + 'wardrobe/';
const ORIGINALS = ROOT + 'originals/';
const PROCESSED = ROOT + 'processed/';
// Small copies for grids. In the cache folder: disposable, never backed up.
const CACHE = FileSystem.cacheDirectory ?? '';
const THUMBS = CACHE + 'thumbs/';
/**
 * Where expo-camera, expo-image-picker and expo-image-manipulator leave full copies of photos. A copy goes once
 * its import is saved; the folders are emptied only by "Delete all data", as unfinished photos wait in them.
 */
const PHOTO_CACHES = ['Camera', 'ImagePicker', 'ImageManipulator'];
const MB = 1024 * 1024;
const THUMB_WIDTH = 360;
/** Longest side of a stored photo: sharp on any phone, and a large wardrobe still fits in one backup. */
const MAX_SIDE = 2000;
const oneAtATime = serialQueue();
/** Thumbnails known to be on disk this session, by photo path, so a remounted cell shows its photo at once. */
const ready = new Map<string, string>();
// Photo file names are unique (new ids per save), so the path identifies the content.
const thumbPath = (path: string, ext = '.webp') => THUMBS + path.replace(/[^a-zA-Z0-9]/g, '_').slice(-120) + ext;

function extensionOf(uri: string): string {
  const m = /\.(jpg|jpeg|png|heic|webp)(?:\?|$)/i.exec(uri);
  return m && m[1] ? '.' + m[1].toLowerCase() : '.jpg';
}

async function copyOriginal(uri: string, dest: string): Promise<{ path: string; bytes: number | null }> {
  try {
    await FileSystem.copyAsync({ from: uri, to: dest });
  } catch (e) {
    // A full phone leaves the first part of the photo behind.
    await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
    throw e;
  }
  return { path: dest, bytes: await sizeOf(dest) };
}

async function sizeOf(path: string): Promise<number | null> {
  const info = await FileSystem.getInfoAsync(path);
  return info.exists && 'size' in info ? (info.size as number) : null;
}

/** Android does not report a full disk while encoding, which would leave a cut-off photo. */
async function needRoom(bytes: number): Promise<void> {
  if ((await FileSystem.getFreeDiskStorageAsync()) < bytes) throw new Error('No space left on device');
}

/** Write an edited photo into the originals, as the kind of file it came from: JPEG would turn see-through parts black. */
async function storeEncoded(image: ImageRef, from: string, id: string, compress: number): Promise<{ path: string; bytes: number | null }> {
  await needRoom(Math.max(32 * MB, image.width * image.height * 4));
  const kept = extensionOf(from);
  const [ext, format] =
    kept === '.png' ? [kept, SaveFormat.PNG] : kept === '.webp' ? [kept, SaveFormat.WEBP] : ['.jpg', SaveFormat.JPEG];
  const result = await image.saveAsync({ format, compress });
  const path = ORIGINALS + id + ext;
  await FileSystem.moveAsync({ from: result.uri, to: path });
  return { path, bytes: await sizeOf(path) };
}

/** Store a copy scaled down to MAX_SIDE. Null when the photo is already small enough to keep as it is. */
async function storeSmaller(uri: string, id: string) {
  // Decoded within these bounds and never enlarged, so a result below them means the photo already fits.
  const context = ImageManipulator.manipulate(uri, { maxWidth: MAX_SIDE, maxHeight: MAX_SIDE });
  try {
    const image = await context.renderAsync();
    try {
      const { width, height } = image;
      if (Math.max(width, height) < MAX_SIDE - 2) return null; // 2: decoders round differently
      return { ...(await storeEncoded(image, uri, id, 0.85)), width, height };
    } finally {
      image.release(); // a batch would otherwise hold every decoded photo in memory
    }
  } finally {
    context.release();
  }
}

export const ImageService = {
  /** Path of a small copy of a stored photo, made on first use. Made one by one to spare memory. */
  thumbnail(path: string): Promise<string> {
    const dest = thumbPath(path);
    return oneAtATime(async () => {
      if ((await FileSystem.getInfoAsync(dest)).exists) {
        ready.set(path, dest);
        return dest;
      }
      await needRoom(4 * MB);
      const rendered = await ImageManipulator.manipulate(path).resize({ width: THUMB_WIDTH }).renderAsync();
      // WebP keeps see-through parts, which JPEG would turn black.
      const result = await rendered.saveAsync({ format: SaveFormat.WEBP, compress: 0.8 });
      await FileSystem.makeDirectoryAsync(THUMBS, { intermediates: true });
      await FileSystem.moveAsync({ from: result.uri, to: dest });
      ready.set(path, dest);
      return dest;
    });
  },

  readyThumbnail: (path: string): string | null => ready.get(path) ?? null,
  /** Android may clear the cache folder while the app runs: call this when a thumbnail fails to load. */
  forgetThumbnail: (path: string): void => void ready.delete(path),

  root: ROOT,
  originalsDir: ORIGINALS,
  processedDir: PROCESSED,

  /** Names directly under a photo folder (the root by default); empty before the first photo. */
  async list(dir = ROOT): Promise<string[]> {
    const info = await FileSystem.getInfoAsync(dir);
    return info.exists ? FileSystem.readDirectoryAsync(dir) : [];
  },

  /** When a file was last written, in ms; null when that is not known. */
  async modifiedAt(path: string): Promise<number | null> {
    const info = await FileSystem.getInfoAsync(path);
    return info.exists && info.modificationTime ? info.modificationTime * 1000 : null;
  },

  async ensureDirs(): Promise<void> {
    for (const dir of [ORIGINALS, PROCESSED]) {
      const info = await FileSystem.getInfoAsync(dir);
      if (!info.exists) {
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      }
    }
  },

  /**
   * Copy a picked/captured image into permanent local storage, scaled down if it is very large.
   * Returns stored path + size, and the new dimensions when it was scaled.
   */
  async saveOriginal(uri: string, id: string): Promise<{ path: string; bytes: number | null; width?: number; height?: number }> {
    const smaller = await oneAtATime(() => storeSmaller(uri, id)).catch((e) => {
      console.warn('Could not scale the photo down, keeping it as it is', e);
      return null;
    });
    return smaller ?? copyOriginal(uri, ORIGINALS + id + extensionOf(uri));
  },

  /** Write a cropped copy beside the originals. The source file is left untouched. */
  async crop(path: string, trim: Trim, id: string): Promise<{ path: string; bytes: number | null }> {
    const full = await ImageManipulator.manipulate(path).renderAsync();
    const rendered = await ImageManipulator.manipulate(path).crop(cropRect(full.width, full.height, trim)).renderAsync();
    await this.ensureDirs();
    return storeEncoded(rendered, path, id, 0.92);
  },

  /** Remove every photo and every copy of one. Unlike deleteFile, a failure is reported: the user asked for erasure. */
  async deleteAll(): Promise<void> {
    await FileSystem.deleteAsync(ROOT, { idempotent: true });
    ready.clear();
    for (const dir of [THUMBS, ...PHOTO_CACHES.map((name) => CACHE + name)]) await FileSystem.deleteAsync(dir, { idempotent: true });
    // An unfinished backup, restore or export leaves its file directly in the cache folder.
    for (const name of await FileSystem.readDirectoryAsync(CACHE)) {
      if (name === 'restore.bin' || name.startsWith('wardrobe-')) await FileSystem.deleteAsync(CACHE + name, { idempotent: true });
    }
    await Image.clearMemoryCache();
    // False when Android has no screen to work from: then remove the image loader's folder itself.
    if (!(await Image.clearDiskCache())) await FileSystem.deleteAsync(CACHE + 'image_manager_disk_cache', { idempotent: true });
    await this.ensureDirs();
  },

  /** Write a rotated copy beside the originals. The source file is left untouched. */
  async rotate(path: string, id: string): Promise<{ path: string; bytes: number | null }> {
    const rendered = await ImageManipulator.manipulate(path).rotate(90).renderAsync();
    await this.ensureDirs();
    return storeEncoded(rendered, path, id, 0.92);
  },

  /** Deletes the camera's or picker's own copy of a photo. Any other file is left alone. Never throws. */
  async discardSource(uri: string): Promise<void> {
    if (PHOTO_CACHES.some((name) => isInside(uri, CACHE + name + '/'))) await this.deleteFile(uri);
  },

  /** The same picture, byte for byte. */
  async sameFile(a: string, b: string): Promise<boolean> {
    const [x, y] = await Promise.all([a, b].map((path) => FileSystem.getInfoAsync(path, { md5: true })));
    return !!x?.exists && !!y?.exists && !!x.md5 && x.md5 === y.md5;
  },

  /**
   * Best-effort deletion of a stored original. Used to clean up an orphaned copy when the database
   * writes for that photo fail or are rolled back, so a failed import never leaves a stray file on
   * disk. Never throws — cleanup failures must not mask the original import error.
   */
  async deleteFile(path: string): Promise<void> {
    try {
      ready.delete(path);
      await FileSystem.deleteAsync(path, { idempotent: true });
      // A deleted photo must not live on as a thumbnail.
      await FileSystem.deleteAsync(thumbPath(path), { idempotent: true });
      await FileSystem.deleteAsync(thumbPath(path, '.jpg'), { idempotent: true }); // from older versions
    } catch {
      // swallow: this is best-effort recovery, not a user-facing operation
    }
  },
};
