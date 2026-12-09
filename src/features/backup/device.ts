/** Device file access for backup and restore. All offline: the user picks where files go. */
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Legacy from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';
import type { SQLiteDB } from '../../db/port';
import { ImageService } from '../../services/images';
import { createBackup, inspectBackup, mergeBackup, restoreBackup, type BackupFiles, type Manifest } from './backup';
import { decryptingReader, encryptingWriter, isEncrypted } from './crypto';
import type { ByteReader } from './zip';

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

/** Copy 1 MB at a time so a large archive is never held in memory whole. */
function copyInChunks(from: File, to: File): void {
  const input = from.open(FileMode.ReadOnly);
  try {
    const output = to.open(FileMode.WriteOnly);
    try {
      for (let left = input.size ?? 0; left > 0; ) {
        const chunk = input.readBytesSync(Math.min(left, 1 << 20));
        if (chunk.length === 0) throw new Error('The backup could not be read back completely.');
        output.writeBytesSync(chunk);
        left -= chunk.length;
      }
    } finally {
      output.close();
    }
  } finally {
    input.close();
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
  let folder: Directory;
  try {
    folder = await Directory.pickDirectoryAsync();
  } catch (e) {
    if (/cancel/i.test(String(e))) return null;
    throw e;
  }
  const name = `wardrobe-backup-${now.toISOString().replace(/[:.]/g, '-')}${password ? '.zip.enc' : '.zip'}`;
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
    copyInChunks(temp, target);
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
  const local = new File(Paths.cache, 'restore.bin');
  if (local.exists) local.delete();
  await picked.result.copy(local);
  return { file: local, encrypted: await withReader(local, isEncrypted) };
}

/** Validate all of it without changing anything. */
export async function openBackup(file: File, password: string): Promise<Manifest> {
  return (await withContents(file, password, inspectBackup)).manifest;
}

/** A folder name that cannot collide with an earlier restore or merge in the same millisecond. */
const restoreStamp = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export async function replaceWithBackup(db: SQLiteDB, file: File, password: string): Promise<Manifest> {
  const manifest = await withContents(file, password, (r) => restoreBackup(db, files, r, ImageService.root, restoreStamp()));
  file.delete();
  return manifest;
}

export async function addFromBackup(db: SQLiteDB, file: File, password: string) {
  const added = await withContents(file, password, (r) => mergeBackup(db, files, r, ImageService.root, restoreStamp()));
  file.delete();
  return added;
}
