/** Device file access for backup and restore. All offline: the user picks where files go. */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Legacy from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import type { SQLiteDB } from '../../db/port';
import { ImageService } from '../../services/images';
import { copyFileInChunks } from '../../services/files';
import { createBackup, inspectBackup, mergeBackup, restoreBackup, type BackupFiles, type Manifest } from './backup';
import { decryptingReader, encryptingWriter, isEncrypted } from './crypto';
import { MAX_ZIP_BYTES, type ByteReader } from './zip';

const RESTORE_COPY = 'restore.bin';
const BACKUP_PREFIX = 'wardrobe-backup-';

const files: BackupFiles = {
  async readFile(path) {
    const file = new File(path);
    return file.exists ? file.bytes() : null;
  },
  async writeFile(path, data) {
    const file = new File(path);
    file.create({ overwrite: true });
    file.write(data);
  },
  async makeDir(path) {
    await Legacy.makeDirectoryAsync(path, { intermediates: true });
  },
  async deleteDir(path) {
    await Legacy.deleteAsync(path, { idempotent: true });
  },
  deleteFile: (path) => ImageService.deleteFile(path),
};

async function withReader<T>(file: File, use: (r: ByteReader) => Promise<T>): Promise<T> {
  const handle = file.open(FileMode.ReadOnly);
  try {
    return await use({
      size: handle.size ?? 0,
      async read(offset, length) {
        handle.offset = offset;
        return handle.readBytesSync(length);
      },
    });
  } finally {
    handle.close();
  }
}

/**
 * Build the archive in app cache, then copy it to a folder the user chooses. Null if cancelled.
 * With a password the file is encrypted as it is written; plain data never reaches disk.
 */
export async function exportBackup(
  db: SQLiteDB,
  appVersion: string,
  now: Date,
  password: string,
): Promise<{ name: string; manifest: Manifest } | null> {
  // The archive is built on the phone first, and photos hardly compress: refuse before a long wait.
  const photos = new Directory(ImageService.root);
  const size = photos.exists ? (photos.size ?? 0) : 0;
  if (size > MAX_ZIP_BYTES) throw new Error('Your photos take up more than 4 GB, which is too much for one backup.');
  if (Paths.availableDiskSpace < size + 10 * 1024 * 1024) throw new Error('No space left on device');
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (e) {
    if (/cancel/i.test(String(e))) return null;
    throw e;
  }
  const name = `${BACKUP_PREFIX}${now.toISOString().replace(/[:.]/g, '-')}${password ? '.zip.enc' : '.zip'}`;
  const temp = new File(Paths.cache, name);
  temp.create({ overwrite: true });
  try {
    const handle = temp.open(FileMode.WriteOnly);
    let manifest: Manifest;
    try {
      const plain = { write: async (b: Uint8Array) => handle.writeBytesSync(b) };
      const sealed = password ? await encryptingWriter(plain, password, (n) => Crypto.getRandomBytes(n)) : null;
      manifest = await createBackup(db, files, sealed ?? plain, { appVersion, exportedAt: now.toISOString() });
      await sealed?.finish();
    } finally {
      handle.close();
    }
    const target = folder.createFile(name, password ? 'application/octet-stream' : 'application/zip');
    try {
      copyFileInChunks(temp, target);
    } catch (e) {
      target.delete(); // a truncated file must not pass for a backup
      throw e;
    }
    return { name, manifest };
  } finally {
    if (temp.exists) temp.delete();
  }
}

/** Run `use` on the archive's contents, decrypting if a password is given. */
const withContents = <T>(file: File, password: string, use: (r: ByteReader) => Promise<T>) =>
  withReader(file, async (r) => use(password ? await decryptingReader(r, password) : r));

/** Pick a backup and copy it into app cache. Null if cancelled. */
export async function pickBackup(): Promise<{ file: File; encrypted: boolean } | null> {
  const picked = await File.pickFileAsync({ mimeTypes: ['application/zip', 'application/octet-stream'] });
  if (picked.canceled) return null;
  const local = new File(Paths.cache, RESTORE_COPY);
  if (local.exists) local.delete();
  try {
    await picked.result.copy(local);
    return { file: local, encrypted: await withReader(local, isEncrypted) };
  } catch (e) {
    if (local.exists) local.delete();
    throw e;
  }
}

/** A backup or restore that Android cut short leaves a readable copy of everything in the cache. */
export function clearLeftovers(): void {
  try {
    for (const item of Paths.cache.list()) {
      if (item instanceof File && (item.name === RESTORE_COPY || item.name.startsWith(BACKUP_PREFIX))) item.delete();
    }
  } catch (e) {
    console.warn('Could not clear old backup copies', e);
  }
}

/** Validate all of it without changing anything. */
export async function openBackup(file: File, password: string): Promise<Manifest> {
  return (await withContents(file, password, inspectBackup)).manifest;
}

/** A folder name that cannot collide with an earlier restore or merge in the same millisecond. */
const restoreStamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export async function replaceWithBackup(db: SQLiteDB, file: File, password: string): Promise<Manifest> {
  try {
    return await withContents(file, password, (r) => restoreBackup(db, files, r, ImageService.root, restoreStamp()));
  } finally {
    if (file.exists) file.delete();
  }
}

export async function addFromBackup(db: SQLiteDB, file: File, password: string) {
  try {
    return await withContents(file, password, (r) => mergeBackup(db, files, r, ImageService.root, restoreStamp()));
  } finally {
    if (file.exists) file.delete();
  }
}
