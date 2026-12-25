import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import type { SQLiteDB } from '../../src/db/port';
import { IngestionRepository } from '../../src/features/ingestion/repository';
import { IngestionService, type ImageStore } from '../../src/features/ingestion/service';
import {
  MIN_AGE_MS,
  PHOTO_COLUMNS,
  isSettled,
  removeUnusedPhotos,
  unusedPhotos,
  type PhotoFiles,
} from '../../src/features/ingestion/unusedPhotos';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const OLD = NOW - 30 * MIN_AGE_MS;
const ROOT = 'file:///data/wardrobe/';
const ORIGINALS = ROOT + 'originals/';

async function wardrobe() {
  const db = new NodeSqliteDB();
  await migrate(db);
  return db;
}

const garment = (db: SQLiteDB, id: string, path: string | null, retired: string | null = null) =>
  db.runAsync('INSERT INTO garments (id, name, image_path, retired_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, id, path, retired, 'x', 'x']);

/** A photo folder in memory: path to modified time (null when the system does not say). */
function folder(start: Record<string, number | null>) {
  const map = new Map(Object.entries(start));
  const files: PhotoFiles = {
    root: ROOT,
    originalsDir: ORIGINALS,
    list: async (dir = ROOT) => [...new Set([...map.keys()].filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length).split('/')[0]!))],
    modifiedAt: async (p) => map.get(p) ?? null,
    deleteFile: async (p) => void map.delete(p),
  };
  return { files, left: () => [...map.keys()].sort() };
}

export default async function (check: Check) {
  await check('photo clean-up: the decision keeps anything a record names and anything that is not a photo', () => {
    const files = [ORIGINALS + 'a.jpg', ORIGINALS + 'b.jpg', ORIGINALS + 'notes.txt', ORIGINALS + 'folder'];
    assert.deepEqual(unusedPhotos(files, { paths: [ORIGINALS + 'a.jpg'], owners: 1 }), [ORIGINALS + 'b.jpg']);
    // Matched by name: the app's folder may have moved since the path was stored.
    assert.deepEqual(unusedPhotos(files, { paths: ['file:///old/place/wardrobe/originals/a.jpg', 'b.jpg'], owners: 1 }), []);
    // Nothing owned, or records that match no file at all: this is not a database to delete by.
    assert.deepEqual(unusedPhotos(files, { paths: [ORIGINALS + 'a.jpg'], owners: 0 }), []);
    assert.deepEqual(unusedPhotos(files, { paths: [], owners: 3 }), []);
    assert.deepEqual(unusedPhotos(files, { paths: [ORIGINALS + 'z.jpg'], owners: 3 }), []);
    assert.deepEqual(unusedPhotos([], { paths: [], owners: 1 }), []);
  });

  await check('photo clean-up: only files with a known date at least a day old count as settled', () => {
    assert.equal(isSettled(NOW - MIN_AGE_MS, NOW), true);
    assert.equal(isSettled(NOW - MIN_AGE_MS + 1, NOW), false);
    assert.equal(isSettled(NOW + MIN_AGE_MS, NOW), false);
    assert.equal(isSettled(null, NOW), false);
    assert.equal(isSettled(0, NOW), false);
  });

  await check('photo clean-up: the column list covers every path column in the schema', async () => {
    const db = await wardrobe();
    const found: string[] = [];
    for (const { name } of await db.getAllAsync<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      for (const c of await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${name})`)) {
        if (/path|uri|file/i.test(c.name)) found.push(`${name}.${c.name}`);
      }
    }
    assert.deepEqual(found.sort(), PHOTO_COLUMNS.map((c) => c.join('.')).sort());
  });

  await check('photo clean-up: strays go, and photos of every kind of record stay', async () => {
    const db = await wardrobe();
    const names = ['worn', 'gone', 'import', 'meta', 'look'];
    const start = Object.fromEntries([...names, 'stray'].map((n) => [`${ORIGINALS}${n}.jpg`, OLD]));
    const { files, left } = folder({
      ...start,
      [ORIGINALS + 'new.jpg']: NOW - 60_000, // an import whose row is not written yet
      [ORIGINALS + 'undated.jpg']: null,
      [ROOT + 'processed/cutout.png']: OLD,
      // Both styles of restore folder; every restore reuses the same file names.
      [ROOT + 'restored-1700000000000/assets-1.jpg']: OLD,
      [ROOT + 'restored-1700000000000/assets-2.jpg']: OLD,
      [ROOT + 'restored-1800000000000-ab12cd/assets-1.jpg']: OLD,
      [ROOT + 'restored-1800000000000-ab12cd/assets-3.jpg']: OLD,
      [ROOT + 'restored-mine/assets-9.jpg']: OLD,
    });
    await garment(db, 'g1', ORIGINALS + 'worn.jpg');
    await garment(db, 'g2', ORIGINALS + 'gone.jpg', '2026-01-01');
    await garment(db, 'g3', ROOT + 'restored-1800000000000-ab12cd/assets-1.jpg');
    await garment(db, 'g4', null);
    await new IngestionRepository(db).insert({ id: 'i', image_id: 'i', source: 'gallery', original_path: ORIGINALS + 'import.jpg', content_hash: 'h', created_at: 'x' });
    await db.runAsync("INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, created_at) VALUES ('m', 'garment', 'g1', ?, 'original', 'x')", [ORIGINALS + 'meta.jpg']);
    await db.runAsync("INSERT INTO outfits (id, name, image_path, created_at, updated_at) VALUES ('o', 'o', ?, 'x', 'x')", [ORIGINALS + 'look.jpg']);

    const before = left();
    const removed = await removeUnusedPhotos(db, files, NOW);
    const expected = [
      ORIGINALS + 'stray.jpg',
      ROOT + 'restored-1700000000000/assets-2.jpg',
      ROOT + 'restored-1800000000000-ab12cd/assets-3.jpg',
    ];
    assert.deepEqual(removed.sort(), expected.sort());
    assert.deepEqual(left(), before.filter((p) => !expected.includes(p)));
    assert.deepEqual(await removeUnusedPhotos(db, files, NOW), []);
  });

  await check('photo clean-up: an empty database or any failed read deletes nothing', async () => {
    const empty = folder({ [ORIGINALS + 'a.jpg']: OLD, [ORIGINALS + 'b.jpg']: OLD });
    assert.deepEqual(await removeUnusedPhotos(await wardrobe(), empty.files, NOW), []);
    assert.equal(empty.left().length, 2);

    for (const [table] of PHOTO_COLUMNS) {
      const db = await wardrobe();
      await garment(db, 'g', ORIGINALS + 'a.jpg');
      const real = db.getAllAsync.bind(db);
      db.getAllAsync = async (sql: string, params?: never) => {
        if (sql.includes(`FROM ${table} `)) throw new Error('disk I/O error');
        return real(sql, params);
      };
      const { files, left } = folder({ [ORIGINALS + 'a.jpg']: OLD, [ORIGINALS + 'b.jpg']: OLD });
      await assert.rejects(removeUnusedPhotos(db, files, NOW), /disk I\/O/);
      assert.equal(left().length, 2, table);
    }

    const db = await wardrobe();
    await garment(db, 'g', ORIGINALS + 'a.jpg');
    const { files, left } = folder({ [ORIGINALS + 'a.jpg']: OLD, [ORIGINALS + 'b.jpg']: OLD, [ORIGINALS + 'c.jpg']: OLD });
    files.modifiedAt = async (p) => {
      if (p.endsWith('c.jpg')) throw new Error('unreadable');
      return OLD;
    };
    await assert.rejects(removeUnusedPhotos(db, files, NOW));
    assert.equal(left().length, 3);
  });

  await check('import: a scaled-down photo records its new size and is still recognised when picked again', async () => {
    const db = await wardrobe();
    const images: ImageStore = {
      ensureDirs: async () => {},
      saveOriginal: async (uri, id) => ({ path: `${ORIGINALS}${id}.jpg`, bytes: 500, ...(uri === 'big' ? { width: 1500, height: 2000 } : {}) }),
      deleteFile: async () => {},
    };
    // As on the device, the hash is of the file that is handed in.
    const service = new IngestionService(db, { hashFile: async (uri) => `hash of ${uri}`, images });
    const pick = [
      { uri: 'big', source: 'gallery' as const, width: 3000, height: 4000 },
      { uri: 'small', source: 'gallery' as const, width: 800, height: 600 },
    ];
    assert.equal((await service.importBatch(pick)).imported, 2);
    const sizes = async (sql: string) => (await db.getAllAsync<{ width: number; height: number }>(sql)).map((r) => `${r.width}x${r.height}`).sort();
    assert.deepEqual(await sizes('SELECT width, height FROM ingestion_records'), ['1500x2000', '800x600']);
    assert.deepEqual(await sizes('SELECT width, height FROM image_metadata'), ['1500x2000', '800x600']);
    const again = await service.importBatch(pick);
    assert.deepEqual([again.imported, again.duplicates], [0, 2]);
  });

  await check('delete all: it empties the folders the installed camera, picker and editor write to', () => {
    const root = path.join(__dirname, '../..');
    const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
    const named = (file: string, pattern: RegExp) => pattern.exec(read(`node_modules/${file}`))?.[1];
    // Read as text: the module imports native code, which Node cannot load.
    const emptied = /const PHOTO_CACHES = \[(.*)\]/.exec(read('src/services/images.ts'))![1]!.split(', ').map((s) => s.slice(1, -1));
    assert.deepEqual(emptied, [
      named('expo-camera/android/src/main/java/expo/modules/camera/tasks/ResolveTakenPicture.kt', /DIRECTORY_NAME = "(\w+)"/),
      named('expo-image-picker/android/src/main/java/expo/modules/imagepicker/ImagePickerConstants.kt', /CACHE_DIR_NAME = "(\w+)"/),
      named('expo-image-manipulator/android/src/main/java/expo/modules/imagemanipulator/FileUtils.kt', /File\(cacheDirectory, "(\w+)"\)/),
    ]);
  });
}
