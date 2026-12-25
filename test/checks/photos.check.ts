import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import type { SQLiteDB } from '../../src/db/port';
import { IngestionRepository } from '../../src/features/ingestion/repository';
import { BACKUP_TABLES, createBackup, finishWipe, inspectBackup, wipeRecords, type BackupFiles } from '../../src/features/backup/backup';
import { ZipWriter } from '../../src/features/backup/zip';
import { IngestionService, isInside, type ImageStore } from '../../src/features/ingestion/service';
import { dropShots, keepShots, pendingShots } from '../../src/features/ingestion/pendingShots';
import { PreferencesRepository } from '../../src/features/preferences/repository';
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

function readerOf(parts: Uint8Array[]) {
  const zip = Buffer.concat(parts);
  return { size: zip.length, read: async (at: number, n: number) => new Uint8Array(zip.subarray(at, at + n)) };
}

/** What a backup of this wardrobe holds. */
async function backedUp(db: SQLiteDB) {
  const none: BackupFiles = { readFile: async () => null, writeFile: async () => {}, makeDir: async () => {}, deleteDir: async () => {}, deleteFile: async () => {} };
  const parts: Uint8Array[] = [];
  await createBackup(db, none, { write: async (b) => void parts.push(b.slice()) }, { appVersion: '1', exportedAt: new Date(NOW).toISOString() });
  return inspectBackup(readerOf(parts));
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

  await check('import: only the app\'s own temporary copies count as its own', () => {
    const cache = 'file:///data/user/0/app/cache/Camera/';
    assert.equal(isInside(cache + 'a.jpg', cache), true);
    for (const uri of ['file:///data/user/0/app/files/wardrobe/originals/a.jpg', 'content://media/1', cache + '../../files/a.jpg', cache + '%2E%2e/a.jpg', cache + '..%2Fa.jpg', 'file:///data/user/0/app/cache/CameraX/a.jpg']) {
      assert.equal(isInside(uri, cache), false, uri);
    }
    // The browser preview has no cache folder.
    assert.equal(isInside('Camera/a.jpg', 'Camera/'), false);
  });

  await check('import: the picked copy goes after its record is saved, and stays while a retry needs it', async () => {
    const db = await wardrobe();
    const discarded: string[] = [];
    const service = new IngestionService(db, {
      hashFile: async (uri) => uri,
      images: {
        ensureDirs: async () => {},
        saveOriginal: async (uri, id) => {
          if (uri === 'bad') throw new Error('disk full');
          return { path: `${ORIGINALS}${id}.jpg`, bytes: 1 };
        },
        deleteFile: async () => {},
        discardSource: async (uri) => {
          assert.ok(await new IngestionRepository(db).existsByHash(uri), uri);
          discarded.push(uri);
        },
      },
    });
    const pick = ['a', 'bad', 'b'].map((uri) => ({ uri, source: 'camera' as const }));
    assert.equal((await service.importBatch(pick)).failed, 1);
    assert.deepEqual(discarded, ['a', 'b']);
    await service.importBatch([pick[0]!]);
    assert.deepEqual(discarded, ['a', 'b', 'a']);
  });

  await check('camera: accepted shots are remembered until imported or thrown away, and stay out of backups', async () => {
    const db = await wardrobe();
    const shot = (uri: string) => ({ uri, width: 1, height: 2, source: 'camera' as const });
    await Promise.all([keepShots(db, [shot('a')]), keepShots(db, [shot('b'), shot('a')]), keepShots(db, [shot('c')])]);
    assert.deepEqual(await pendingShots(db), [shot('a'), shot('b'), shot('c')]);
    await dropShots(db, ['b', 'unknown']);
    assert.deepEqual((await pendingShots(db)).map((p) => p.uri), ['a', 'c']);
    assert.deepEqual((await backedUp(db)).data.preferences, []);
    await new PreferencesRepository(db).set('pending_shots', '{broken');
    assert.deepEqual(await pendingShots(db), []);
    // A failed read must not look like an empty list, or the next shot would overwrite it.
    db.getFirstAsync = async () => {
      throw new Error('disk I/O error');
    };
    await assert.rejects(keepShots(db, [shot('d')]));
  });

  await check('delete all: cut short at any point, the next start finishes it and never takes a photo in use', async () => {
    let wiped = 0;
    const images = { deleteAll: async () => void wiped++ };
    const failing = { deleteAll: async () => Promise.reject(new Error('busy')) };
    const db = await wardrobe();
    await garment(db, 'g', ORIGINALS + 'a.jpg');
    await finishWipe(db, images);
    assert.equal(wiped, 0, 'nothing was asked to go');

    await wipeRecords(db);
    await assert.rejects(finishWipe(db, failing));
    await finishWipe(db, images);
    await finishWipe(db, images);
    assert.equal(wiped, 1);

    // The files could not be deleted and the user went on: new clothes, or a shot still to import.
    await wipeRecords(db);
    await garment(db, 'new', ORIGINALS + 'b.jpg');
    assert.deepEqual((await backedUp(db)).data.preferences, []);
    await finishWipe(db, images);
    assert.equal(wiped, 1);
    await wipeRecords(db);
    await keepShots(db, [{ uri: 'shot', width: null, height: null, source: 'camera' }]);
    await finishWipe(db, images);
    assert.equal(wiped, 1);

    // If the wipe itself fails, everything is as it was.
    await garment(db, 'kept', ORIGINALS + 'c.jpg');
    const run = db.runAsync.bind(db);
    db.runAsync = async (sql, params) => (sql.includes('INTO preferences') ? Promise.reject(new Error('disk full')) : run(sql, params));
    await assert.rejects(wipeRecords(db), /disk full/);
    db.runAsync = run;
    await finishWipe(db, images);
    assert.equal(wiped, 1);
    assert.ok(await db.getFirstAsync("SELECT 1 AS x FROM garments WHERE id = 'kept'"));
  });

  await check('delete all: deleted text cannot be read from the database file any more', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'thwear-wipe-'));
    const file = path.join(dir, 'w.db');
    const db = new NodeSqliteDB(file);
    try {
      await db.execAsync('PRAGMA journal_mode = WAL');
      await migrate(db);
      await garment(db, 'very private words', null);
      const found = () => [file, file + '-wal'].some((f) => readFileSync(f).includes('very private words'));
      await wipeRecords(db);
      assert.equal(found(), true);
      await finishWipe(db, { deleteAll: async () => {} });
      assert.equal(found(), false);
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await check('backup: a changed file with no readable date or a record without an id is refused', async () => {
    const db = await wardrobe();
    await garment(db, 'g', null);
    const good = await backedUp(db);
    const reopen = async (manifest: object, data: object) => {
      const parts: Uint8Array[] = [];
      const zip = new ZipWriter({ write: async (b) => void parts.push(b.slice()) });
      for (const [name, value] of [['data.json', data], ['manifest.json', manifest]] as const) await zip.add(name, new TextEncoder().encode(JSON.stringify(value)));
      await zip.finish();
      return inspectBackup(readerOf(parts));
    };
    await reopen(good.manifest, good.data);
    for (const exportedAt of [undefined, 5, 'yesterday-ish', null]) await assert.rejects(reopen({ ...good.manifest, exportedAt }, good.data), /date/);
    for (const id of [null, 7, '']) await assert.rejects(reopen(good.manifest, { ...good.data, garments: [{ ...good.data.garments[0], id }] }), /no id/);
    // The rule covers exactly the tables that have an id.
    for (const t of BACKUP_TABLES) {
      const hasId = (await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${t})`)).some((c) => c.name === 'id');
      const manifest = { ...good.manifest, counts: { ...good.manifest.counts, [t]: 1 } };
      const attempt = reopen(manifest, { ...good.data, [t]: [{}] });
      await (hasId ? assert.rejects(attempt, /no id/, t) : attempt);
    }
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
