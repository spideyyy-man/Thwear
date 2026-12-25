/* Planner, wear history, insights, bulk operations, outfit tools, backup/restore and scale. */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { NodeSqliteDB } from './nodeSqliteAdapter';
import { migrate, MIGRATIONS } from '../src/db/migrations';
import { seedTaxonomy } from '../src/taxonomy/taxonomy';
import { GarmentRepository } from '../src/features/garments/repository';
import { OutfitRepository } from '../src/features/outfits/repository';
import { IngestionRepository } from '../src/features/ingestion/repository';
import { PreferencesRepository } from '../src/features/preferences/repository';
import { PlannerRepository, WearConflictError } from '../src/features/planner/repository';
import { addDays, fromDateKey, toDateKey, weekOf } from '../src/features/planner/dates';
import { loadInsights } from '../src/features/insights/repository';
import { createBackup, inspectBackup, restoreBackup, BACKUP_TABLES, type BackupFiles } from '../src/features/backup/backup';
import type { ByteReader, ByteWriter } from '../src/features/backup/zip';
import { BODY_MODELS, bodyModel, shapeFor } from '../src/features/studio/models';
import { isolate } from '../src/features/studio/cutout';
import { GARMENT_CLASSES } from '../src/taxonomy/taxonomy';
import { packingShareText } from '../src/features/packing/display';
import { addSample, hasSample, removeSample, SAMPLE_GARMENTS } from '../src/features/sample/sample';
import { csvField } from '../src/features/export/csv';
import { rebaseImagePaths, unusedRestoreDirs } from '../src/features/backup/paths';
import { NO_TRIM, cropRect, trimBy } from '../src/features/garments/crop';
import { randomBytes } from 'node:crypto';
import { mergeBackup } from '../src/features/backup/backup';
import { ZipWriter, readZipEntry, readZipEntries } from '../src/features/backup/zip';
import { decryptingReader, encryptingWriter, isEncrypted } from '../src/features/backup/crypto';
import { backupStatus } from '../src/features/backup/reminder';
import { CollectionRepository } from '../src/features/collections/repository';
import { snapshotGarments, snapshotOutfit, snapshotPackingList } from '../src/features/undo/snapshot';
import { PackingRepository } from '../src/features/packing/repository';
import { arrangeLook } from '../src/features/outfits/look';
import { formatDateInput } from '../src/features/garments/money';
import { launderWorn } from '../src/features/garments/laundry';
import { WishlistRepository } from '../src/features/wishlist/repository';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addReleaseSigning } = require('../plugins/withReleaseSigning');

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
  } catch (e) {
    console.error('FAIL: ' + name);
    throw e;
  }
  passed++;
  console.log('  ok - ' + name);
}

const NOW = '2026-01-01T00:00:00.000Z';
const ROOT = '/docs/wardrobe/';

async function freshDb() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  return {
    db,
    garments: new GarmentRepository(db),
    outfits: new OutfitRepository(db),
    planner: new PlannerRepository(db),
    ingestion: new IngestionRepository(db),
    prefs: new PreferencesRepository(db),
  };
}
type Ctx = Awaited<ReturnType<typeof freshDb>>;

const garment = (c: Ctx, id: string, extra: object = {}) =>
  c.garments.create({ id, class_id: 101, name: id, color: 'Navy', created_at: NOW, updated_at: NOW, ...extra });
const outfit = (c: Ctx, id: string, ids: string[], name = id) =>
  c.outfits.create({ id, name, created_at: NOW, updated_at: NOW }, ids);

function memoryFiles() {
  const map = new Map<string, Uint8Array>();
  let failWrites = false;
  const files: BackupFiles = {
    async readFile(p) {
      return map.get(p) ?? null;
    },
    async writeFile(p, d) {
      if (failWrites) throw new Error('disk full');
      map.set(p, d.slice());
    },
    async makeDir() {},
    async deleteDir(p) {
      for (const k of [...map.keys()]) if (k.startsWith(p)) map.delete(k);
    },
    async deleteFile(p) {
      map.delete(p);
    },
  };
  return { map, files, fail: (v: boolean) => (failWrites = v) };
}

function memoryZip() {
  const chunks: Uint8Array[] = [];
  const writer: ByteWriter = {
    async write(b) {
      chunks.push(b.slice());
    },
  };
  return { writer, bytes: () => new Uint8Array(Buffer.concat(chunks)) };
}
const reader = (b: Uint8Array): ByteReader => ({
  size: b.length,
  async read(offset, length) {
    return b.subarray(offset, offset + length);
  },
});

async function seeded() {
  const c = await freshDb();
  const mem = memoryFiles();
  mem.map.set(ROOT + 'originals/a.jpg', new Uint8Array([1, 2, 3]));
  mem.map.set(ROOT + 'originals/b.jpg', new Uint8Array([4, 5, 6, 7]));
  await garment(c, 'a', { image_path: ROOT + 'originals/a.jpg', bytes: 3 });
  await garment(c, 'b', { image_path: ROOT + 'originals/b.jpg', bytes: 4 });
  await garment(c, 'gone', { image_path: ROOT + 'originals/lost.jpg' });
  await c.garments.setAttributes('a', { brand: 'Uniqlo', season: 'Summer' });
  await outfit(c, 'o1', ['b', 'a'], 'Office');
  await c.planner.setPlan('2026-03-02', 'o1', NOW);
  await c.planner.markWorn('2026-03-01', 'o1', 'rainy', NOW);
  await c.prefs.set('confirm_imports', 'false');
  return { c, mem };
}

async function backupOf(c: Ctx, files: BackupFiles) {
  const zip = memoryZip();
  const manifest = await createBackup(c.db, files, zip.writer, { appVersion: 'test', exportedAt: NOW });
  return { manifest, bytes: zip.bytes() };
}

const dump = async (c: Ctx) => {
  const out: Record<string, unknown[]> = {};
  for (const t of BACKUP_TABLES) out[t] = await c.db.getAllAsync(`SELECT * FROM ${t}`);
  return out;
};

async function main() {
  await check('dates: keys use local days across month, year and leap boundaries', () => {
    assert.equal(toDateKey(new Date(2026, 2, 1, 0, 0)), '2026-03-01');
    assert.equal(toDateKey(new Date(2026, 2, 1, 23, 59)), '2026-03-01');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(addDays('2028-02-28', 1), '2028-02-29');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });
  await check('dates: weeks run Monday to Sunday and round-trip every day of a year', () => {
    assert.deepEqual(weekOf('2026-03-01'), ['2026-02-23', '2026-02-24', '2026-02-25', '2026-02-26', '2026-02-27', '2026-02-28', '2026-03-01']);
    assert.equal(weekOf('2026-03-02')[0], '2026-03-02');
    let day = '2026-01-01';
    for (let i = 0; i < 365; i++, day = addDays(day, 1)) assert.equal(toDateKey(fromDateKey(day)), day);
    assert.equal(day, '2027-01-01');
  });

  await check('planner: one plan per day, changeable and removable', async () => {
    const c = await freshDb();
    await garment(c, 'a');
    await garment(c, 'b');
    await outfit(c, 'o1', ['a', 'b']);
    await outfit(c, 'o2', ['a', 'b']);
    await c.planner.setPlan('2026-03-02', 'o1', NOW);
    await c.planner.setPlan('2026-03-02', 'o2', NOW);
    assert.deepEqual((await c.planner.plansBetween('2026-03-02', '2026-03-08')).map((p) => p.outfit_id), ['o2']);
    assert.equal((await c.planner.history()).length, 0, 'planning must not record a wear');
    await c.planner.clearPlan('2026-03-02');
    assert.equal((await c.planner.upcoming('2026-01-01')).length, 0);
  });

  await check('wear: history survives outfit edits and deletion; unmark removes it', async () => {
    const c = await freshDb();
    for (const id of ['a', 'b', 'x']) await garment(c, id);
    await outfit(c, 'o1', ['a', 'b'], 'Office');
    await c.planner.markWorn('2026-03-01', 'o1', ' long day ', NOW);
    await c.planner.markWorn('2026-03-01', 'o1', 'long day', NOW);
    assert.equal((await c.planner.history()).length, 1, 'repeat taps do not duplicate');
    await c.outfits.addGarment('o1', 'x', NOW);
    assert.equal((await loadInsights(c.db)).neverWorn, 1);
    await c.outfits.remove('o1');
    const [wear] = await c.planner.history();
    assert.deepEqual([wear?.outfit_name, wear?.outfit_id, wear?.note], ['Office', null, 'long day']);
    await c.planner.setNote('2026-03-01', '  ');
    assert.equal((await c.planner.history())[0]?.note, null);
    await c.planner.unmarkWorn('2026-03-01');
    assert.equal((await loadInsights(c.db)).daysWorn, 0);
  });

  await check('wear: an unknown outfit is rejected and leaves the earlier record', async () => {
    const { c } = await seeded();
    await assert.rejects(c.planner.markWorn('2026-03-01', 'nope', null, NOW));
    assert.equal((await c.planner.history())[0]?.outfit_name, 'Office');
  });

  await check('wear: a different outfit cannot overwrite a recorded day without consent', async () => {
    const c = await freshDb();
    for (const id of ['a', 'b']) await garment(c, id);
    await outfit(c, 'o1', ['a', 'b']);
    await outfit(c, 'o2', ['a', 'b']);
    await c.planner.markWorn('2026-03-01', 'o1', 'keep me', NOW);
    await assert.rejects(c.planner.markWorn('2026-03-01', 'o2', null, NOW), WearConflictError);
    const [kept] = await c.planner.history();
    assert.deepEqual([kept?.outfit_id, kept?.note], ['o1', 'keep me'], 'the earlier record is untouched');
    await c.planner.markWorn('2026-03-01', 'o1', 'keep me ', NOW); // repeat tap is a no-op
    assert.equal((await c.planner.history()).length, 1);
    // Changing just the note on the same outfit is refused too.
    await assert.rejects(c.planner.markWorn('2026-03-01', 'o1', 'different', NOW), WearConflictError);
    await c.planner.markWorn('2026-03-01', 'o2', 'changed', NOW, { replace: true });
    const [replaced] = await c.planner.history();
    assert.deepEqual([replaced?.outfit_id, replaced?.note], ['o2', 'changed']);
  });

  await check('insights: empty wardrobe is all zeros', async () => {
    const c = await freshDb();
    const i = await loadInsights(c.db);
    assert.deepEqual([i.garments, i.outfits, i.daysWorn, i.mostWorn.length, i.colors.length], [0, 0, 0, 0, 0]);
  });

  await check('insights: most, least and never worn come from wear records', async () => {
    const c = await freshDb();
    await garment(c, 'a');
    await garment(c, 'b', { color: 'navy ' });
    await garment(c, 'd', { color: 'Red' });
    await garment(c, 'e');
    await outfit(c, 'o1', ['a', 'b']);
    await outfit(c, 'o2', ['a', 'd']);
    await c.planner.markWorn('2026-03-01', 'o1', null, NOW);
    await c.planner.markWorn('2026-03-02', 'o2', null, NOW);
    const i = await loadInsights(c.db);
    assert.deepEqual([i.mostWorn[0]?.id, i.mostWorn[0]?.wears], ['a', 2]);
    assert.equal(i.leastWorn[0]?.wears, 1);
    assert.deepEqual(i.neverWornSample.map((g) => g.id), ['e']);
    assert.deepEqual(i.colors.map((x) => x.n), [3, 1], 'colour case and spaces are merged');
  });

  await check('insights: cost per wear and unused value come straight from purchase prices', async () => {
    const c = await freshDb();
    await garment(c, 'a', { purchase_price_cents: 10_000, purchase_currency: 'USD' });
    await garment(c, 'b', { purchase_price_cents: 5_000, purchase_currency: 'USD' });
    await garment(c, 'c', { purchase_price_cents: 3_000, purchase_currency: 'EUR' });
    await garment(c, 'd'); // no price
    await outfit(c, 'o1', ['a', 'b']);
    await c.planner.markWorn('2026-03-01', 'o1', null, NOW);
    await c.planner.markWorn('2026-03-02', 'o1', null, NOW);
    const i = await loadInsights(c.db);
    assert.deepEqual(
      i.spend.map((s) => [s.currency, s.priced, s.spentCents, s.neverWornCount, s.unusedCents]),
      [['USD', 2, 15_000, 0, 0], ['EUR', 1, 3_000, 1, 3_000]],
      'currencies are reported separately, never summed',
    );
    assert.deepEqual(
      i.costPerWear.map((g) => [g.id, g.wears, g.perWearCents]),
      [['a', 2, 5_000], ['b', 2, 2_500]],
      'worst value first; unpriced and unworn garments are left out',
    );
    // 100,000 yen a wear is not dearer than 50 dollars a wear: they cannot be compared.
    await garment(c, 'yen', { purchase_price_cents: 10_000_000, purchase_currency: 'JPY' });
    await c.planner.addToDay('2026-03-01', 'yen', NOW);
    assert.deepEqual((await loadInsights(c.db)).costPerWear.map((g) => g.id), ['a', 'b', 'yen'], 'the most used currency first');
  });

  await check('outfits: selection order, reorder, add, duplicate', async () => {
    const c = await freshDb();
    for (const id of ['a', 'b', 'x']) await garment(c, id);
    await outfit(c, 'o1', ['b', 'a'], 'N'.repeat(60));
    await c.outfits.addGarment('o1', 'x', NOW);
    const ids = async (o: string) => (await c.outfits.getWithGarments(o))?.garments.map((g) => g.id);
    assert.deepEqual(await ids('o1'), ['b', 'a', 'x']);
    await c.outfits.reorder('o1', ['x', 'b', 'a'], NOW);
    assert.deepEqual(await ids('o1'), ['x', 'b', 'a']);
    await c.outfits.duplicate('o1', 'o2', NOW);
    assert.deepEqual(await ids('o2'), ['x', 'b', 'a']);
    assert.ok((await c.outfits.getWithGarments('o2'))!.name.length <= 60);
  });

  await check('outfits: search, occasion filter and recently-worn order', async () => {
    const c = await freshDb();
    await garment(c, 'a');
    await garment(c, 'b');
    await outfit(c, 'o1', ['a', 'b'], 'Beach');
    await outfit(c, 'o2', ['a', 'b'], 'Office');
    await c.outfits.updateMeta('o2', 'Office', null, 'Work', NOW);
    await c.planner.markWorn('2026-03-01', 'o1', null, NOW);
    assert.equal((await c.outfits.listSummaries({ search: 'off' }))[0]?.id, 'o2');
    assert.equal((await c.outfits.listSummaries({ occasion: 'Work' })).length, 1);
    const worn = await c.outfits.listSummaries({ sort: 'worn' });
    assert.deepEqual([worn[0]?.id, worn[0]?.last_worn, worn[0]?.garment_count], ['o1', '2026-03-01', 2]);
  });

  await check('bulk: availability, attributes without blank overwrite, delete', async () => {
    const { c } = await seeded();
    await c.garments.setAvailableMany(['a', 'b'], false, NOW);
    assert.equal((await c.garments.query({ availableOnly: true })).length, 1);
    await c.garments.setAttributesMany(['a', 'b'], { brand: '', material: 'Cotton' }, NOW);
    assert.deepEqual(await c.garments.getAttributes('a'), { brand: 'Uniqlo', season: 'Summer', material: 'Cotton' });
    const { orphanImagePaths } = await c.garments.removeMany(['a', 'b']);
    assert.equal(orphanImagePaths.length, 2);
    assert.equal((await c.outfits.getWithGarments('o1'))?.garments.length, 0);
    assert.equal(await c.garments.count(), 1);
  });

  await check('bulk: a failing item rolls the whole delete back', async () => {
    const { c } = await seeded();
    await c.db.execAsync("CREATE TRIGGER stop BEFORE DELETE ON garments WHEN old.id = 'b' BEGIN SELECT RAISE(ABORT, 'nope'); END");
    await assert.rejects(c.garments.removeMany(['a', 'b']));
    assert.equal(await c.garments.count(), 3);
  });

  await check('photos: replacing never deletes an imported original', async () => {
    const c = await freshDb();
    await c.ingestion.insert({
      id: 'i', image_id: 'img', source: 'gallery', original_path: '/p/i.jpg', content_hash: 'H',
      detection_provider: 'p', detection_status: 'MODEL_UNAVAILABLE', created_at: NOW,
    });
    await garment(c, 'a', { ingestion_id: 'i', image_path: '/p/i.jpg' });
    assert.equal((await c.garments.replaceImage('a', '/p/new.jpg', 9, NOW)).orphanImagePath, null);
    assert.equal(await c.garments.totalOwnedImageBytes(), 9);
    assert.equal((await c.garments.replaceImage('a', '/p/newer.jpg', 5, NOW)).orphanImagePath, '/p/new.jpg');
    assert.equal((await c.garments.removeWithImage('a')).orphanImagePath, '/p/newer.jpg');
  });

  await check('closet: colour, brand, material and season filters combine; brand is searchable', async () => {
    const { c } = await seeded();
    assert.equal((await c.garments.query({ color: 'navy', brand: 'uniqlo' })).length, 1);
    assert.equal((await c.garments.query({ color: 'Red', brand: 'uniqlo' })).length, 0);
    assert.equal((await c.garments.query({ search: 'uniq' })).length, 1);
    await c.garments.setAttributes('a', { material: 'Cotton' });
    assert.equal((await c.garments.query({ material: 'cotton' })).length, 1);
    assert.equal((await c.garments.query({ material: 'Wool' })).length, 0);
    assert.equal((await c.garments.query({ season: 'summer' })).length, 1);
    assert.equal((await c.garments.query({ season: 'Winter' })).length, 0);
    assert.equal((await c.garments.query({ color: 'Navy', brand: 'uniqlo', material: 'cotton', season: 'Summer' })).length, 1);
    assert.equal((await c.garments.query({ material: 'cotton', season: 'Winter' })).length, 0);
    assert.deepEqual(await c.garments.filterOptions(), {
      colors: ['Navy'], brands: ['Uniqlo'], materials: ['Cotton'], seasons: ['Summer'], sizes: [],
    });
  });

  await check('paths: a moved documents folder is re-pointed once', async () => {
    const { c } = await seeded();
    await rebaseImagePaths(c.db, '/new/place/wardrobe/');
    await rebaseImagePaths(c.db, '/new/place/wardrobe/');
    assert.equal((await c.garments.getById('a'))?.image_path, '/new/place/wardrobe/originals/a.jpg');
  });

  await check('backup: round trip into an empty install keeps every record and photo', async () => {
    const { c, mem } = await seeded();
    const { manifest, bytes } = await backupOf(c, mem.files);
    assert.deepEqual([manifest.assets.length, manifest.missingAssets, manifest.counts.garments], [2, 1, 3]);
    if (process.env.WRITE_BACKUP) writeFileSync(process.env.WRITE_BACKUP, bytes);
    const target = await freshDb();
    const other = memoryFiles();
    await restoreBackup(target.db, other.files, reader(bytes), '/other/wardrobe/', '1');
    assert.equal(await target.garments.count(), 3);
    assert.deepEqual(await target.garments.getAttributes('a'), { brand: 'Uniqlo', season: 'Summer' });
    assert.deepEqual((await target.outfits.getWithGarments('o1'))?.garments.map((g) => g.id), ['b', 'a']);
    assert.equal((await target.planner.history())[0]?.note, 'rainy');
    assert.equal((await target.planner.upcoming('2026-01-01')).length, 1);
    assert.equal(await target.prefs.get('confirm_imports'), 'false');
    const path = (await target.garments.getById('b'))!.image_path!;
    assert.deepEqual([...other.map.get(path)!], [4, 5, 6, 7]);
  });

  await check('backup: purchase details survive a round trip into a fresh install', async () => {
    const { c, mem } = await seeded();
    await c.garments.update('a', { purchase_date: '2025-11-02', purchase_price_cents: 12_345, purchase_currency: 'GBP' }, NOW);
    const { bytes } = await backupOf(c, mem.files);
    const target = await freshDb();
    const other = memoryFiles();
    await restoreBackup(target.db, other.files, reader(bytes), '/other/wardrobe/', '1');
    const back = await target.garments.getById('a');
    assert.deepEqual(
      [back?.purchase_date, back?.purchase_price_cents, back?.purchase_currency],
      ['2025-11-02', 12_345, 'GBP'],
    );
  });

  await check('backup: restoring replaces current data and removes the old photos', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    await garment(c, 'later', { image_path: ROOT + 'originals/later.jpg' });
    mem.map.set(ROOT + 'originals/later.jpg', new Uint8Array([9]));
    await restoreBackup(c.db, mem.files, reader(bytes), ROOT, '2');
    assert.equal(await c.garments.getById('later'), null);
    assert.equal(mem.map.has(ROOT + 'originals/later.jpg'), false);
    assert.equal(mem.map.has(ROOT + 'originals/a.jpg'), false);
    assert.equal(mem.map.size, 2);
  });

  await check('backup: damaged, truncated, foreign and newer files are rejected', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    const flipped = bytes.slice();
    flipped[Buffer.from(bytes).indexOf(Buffer.from([1, 2, 3]))] = 99;
    await assert.rejects(inspectBackup(reader(flipped)), /checksum/);
    await assert.rejects(inspectBackup(reader(bytes.subarray(0, bytes.length - 40))), /not a complete/);
    await assert.rejects(inspectBackup(reader(new TextEncoder().encode('hello'))), /not a complete/);
    await assert.rejects(inspectBackup(reader(new Uint8Array())), /not a complete/);

    // Rebuild the same archive with only the manifest version bumped: valid structure, newer schema.
    const entries = await readZipEntries(reader(bytes));
    const bumped = memoryZip();
    const writer = new ZipWriter(bumped.writer);
    for (const e of entries.values()) {
      const data = await readZipEntry(reader(bytes), e);
      if (e.name === 'manifest.json') {
        const manifest = JSON.parse(new TextDecoder().decode(data)) as { schemaVersion: number };
        manifest.schemaVersion = MIGRATIONS.length + 1;
        await writer.add(e.name, new TextEncoder().encode(JSON.stringify(manifest)));
      } else {
        await writer.add(e.name, data);
      }
    }
    await writer.finish();
    await assert.rejects(inspectBackup(reader(bumped.bytes())), /newer/);
  });

  await check('backup: a failed restore leaves data and photos exactly as before', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    const before = await dump(c);
    const photos = [...mem.map.keys()];
    mem.fail(true);
    await assert.rejects(restoreBackup(c.db, mem.files, reader(bytes), ROOT, '3'), /disk full/);
    mem.fail(false);
    await c.db.execAsync("CREATE TRIGGER stop BEFORE INSERT ON outfits BEGIN SELECT RAISE(ABORT, 'boom'); END");
    await assert.rejects(restoreBackup(c.db, mem.files, reader(bytes), ROOT, '4'), /boom/);
    assert.deepEqual(await dump(c), before);
    assert.deepEqual([...mem.map.keys()], photos);
  });

  await check('upgrade: a v3 database with data reaches the latest schema intact', async () => {
    const db = new NodeSqliteDB();
    for (const m of MIGRATIONS.filter((x) => x.version <= 3)) await db.execAsync(m.up);
    await db.execAsync('PRAGMA user_version = 3');
    await seedTaxonomy(db);
    await db.execAsync(`INSERT INTO garments (id, name, created_at, updated_at) VALUES ('old', 'Old', '${NOW}', '${NOW}');
      INSERT INTO outfits (id, name, created_at, updated_at) VALUES ('o', 'O', '${NOW}', '${NOW}');
      INSERT INTO outfit_garments (outfit_id, garment_id) VALUES ('o', 'old');`);
    await migrate(db);
    assert.equal((await new OutfitRepository(db).getWithGarments('o'))?.garments[0]?.name, 'Old');
  });

  await check('scale: 1,500 garments, 400 outfits and 3 years of wear stay quick', async () => {
    const c = await freshDb();
    await c.db.withTransactionAsync(async () => {
      for (let i = 0; i < 1500; i++) await garment(c, 'g' + i, { name: i === 7 ? 'x'.repeat(500) : 'g' + i });
    });
    for (let i = 0; i < 400; i++) await outfit(c, 'o' + i, ['g' + i, 'g' + (i + 1), 'g' + (i + 2)]);
    let day = '2023-01-01';
    for (let i = 0; i < 1095; i++, day = addDays(day, 1)) await c.planner.markWorn(day, 'o' + (i % 400), null, NOW);
    const timed = async (label: string, fn: () => Promise<unknown>) => {
      // One warm-up (JIT, statement cache), then the median of three samples: a machine-wide stall
      // from an unrelated process should not fail a check that the operation itself is fast.
      await fn();
      const samples: number[] = [];
      for (let i = 0; i < 3; i++) {
        const t = performance.now();
        await fn();
        samples.push(performance.now() - t);
      }
      const ms = samples.sort((a, b) => a - b)[1]!;
      console.log(`      ${label}: ${ms.toFixed(0)} ms (of ${samples.map((s) => s.toFixed(0)).join('/')})`);
      assert.ok(ms < 1000, `${label} took ${ms.toFixed(0)} ms`);
    };
    await timed('closet query', () => c.garments.query({ search: 'g1', limit: -1 }));
    await timed('outfit list', () => c.outfits.listSummaries({ sort: 'worn' }));
    await timed('insights', () => loadInsights(c.db));
    await timed('bulk update 1500', () => c.garments.setAvailableMany(Array.from({ length: 1500 }, (_, i) => 'g' + i), false, NOW));
    await timed('backup', () => backupOf(c, memoryFiles().files));
  });

  await check('rapid actions: simultaneous writes all land, none rolls another back', async () => {
    const c = await freshDb();
    for (const id of ['a', 'b', 'x', 'y']) await garment(c, id);
    await outfit(c, 'o1', ['a', 'b']);
    await Promise.all([
      c.outfits.addGarment('o1', 'x', NOW),
      c.outfits.addGarment('o1', 'y', NOW),
      c.planner.markWorn('2026-03-01', 'o1', null, NOW),
      c.planner.markWorn('2026-03-01', 'o1', null, NOW),
      c.planner.setPlan('2026-03-01', 'o1', NOW),
      c.garments.setAvailableMany(['a', 'b'], false, NOW),
    ]);
    assert.equal((await c.outfits.getWithGarments('o1'))?.garments.length, 4);
    assert.equal((await c.planner.history()).length, 1);
  });

  await check('rapid actions: a failing write does not block the ones queued behind it', async () => {
    const { c } = await seeded();
    const results = await Promise.allSettled([c.planner.markWorn('2026-04-01', 'nope', null, NOW), c.garments.setAvailableMany(['a'], false, NOW)]);
    assert.deepEqual(results.map((r) => r.status), ['rejected', 'fulfilled']);
    assert.equal((await c.garments.getById('a'))?.available, 0);
  });

  await check('backup: random damage anywhere is rejected or restores identically, never half', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    const good = (await inspectBackup(reader(bytes))).data;
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let rejected = 0;
    for (let i = 0; i < 600; i++) {
      const damaged = bytes.slice();
      if (i % 3 === 0) {
        const cut = random(bytes.length);
        await assert.rejects(inspectBackup(reader(damaged.subarray(0, cut))));
        rejected++;
        continue;
      }
      damaged[random(bytes.length)]! ^= 1 + random(255);
      try {
        assert.deepEqual((await inspectBackup(reader(damaged))).data, good);
      } catch (e) {
        if (e instanceof assert.AssertionError) throw e;
        rejected++;
      }
    }
    assert.ok(rejected > 400, `only ${rejected} rejected`);
  });

  await check('backup: a crafted photo name cannot escape the restore folder', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    const target = await freshDb();
    const files = memoryFiles();
    // Same length rewrite of "assets/1.jpg" so offsets stay valid.
    const evil = Buffer.from(Buffer.from(bytes).toString('latin1').split('assets/1.jpg').join('../../1.jpgx'), 'latin1');
    await assert.rejects(restoreBackup(target.db, files.files, reader(new Uint8Array(evil)), ROOT, '9'));
    assert.equal(files.map.size, 0);
  });

  await check('restore leftovers: only unreferenced restore folders are cleaned', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    await restoreBackup(c.db, mem.files, reader(bytes), ROOT, '111');
    assert.deepEqual(await unusedRestoreDirs(c.db, ROOT, ['originals', 'restored-111', 'restored-222-k3j9ab', 'processed']), [ROOT + 'restored-222-k3j9ab/']);
  });

  await check('search text is literal: % and _ are not wildcards', async () => {
    const { c } = await seeded();
    assert.deepEqual(await c.garments.search('%'), []);
    assert.deepEqual(await c.garments.query({ search: '_' }), []);
  });

  await check('csv: text a spreadsheet would run as a formula is neutralised, numbers are not', () => {
    assert.equal(csvField('=1+1'), "'=1+1");
    assert.equal(csvField('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(csvField(-5), '-5');
  });

  await check('3D: seven bodies, and every wearable class has a shape', () => {
    assert.equal(new Set(BODY_MODELS.map((m) => m.id)).size, 7);
    assert.equal(bodyModel('nonsense').id, 'average');
    const unshown = GARMENT_CLASSES.filter((c) => !shapeFor(c.id)).map((c) => c.name);
    assert.deepEqual(unshown, ['sunglasses', 'eyeglasses', 'watch', 'tie', 'gloves', 'socks']);
    assert.equal(shapeFor(null), null);
  });

  await check('3D: a plain background is cut away and painted the garment colour', () => {
    // 10x10 white with a red 4x6 block in it.
    const px = new Uint8ClampedArray(400).fill(255);
    for (let y = 2; y < 8; y++) for (let x = 3; x < 7; x++) px.set([200, 0, 0, 255], (y * 10 + x) * 4);
    const { average, box } = isolate(px, 10, 10);
    assert.deepEqual(box, { x: 3, y: 2, width: 4, height: 6 });
    assert.deepEqual(average, [200, 0, 0]);
    assert.deepEqual([...px.slice(0, 3)], [200, 0, 0]);
    // One flat colour has no garment to find: leave it whole.
    const flat = new Uint8ClampedArray(400).fill(255);
    assert.deepEqual(isolate(flat, 10, 10).box, { x: 0, y: 0, width: 10, height: 10 });
  });

  await check('packing list shares as a tick list', () => {
    assert.equal(packingShareText('Goa', '1 – 3 May', [{ label: 'Tee', packed: true }, { label: 'Jeans', packed: false }]), 'Goa (1 – 3 May)\n[x] Tee\n[ ] Jeans');
  });

  await check('sample wardrobe: added once, and removing it leaves real records alone', async () => {
    const { c } = await seeded();
    const repos = { db: c.db, garments: c.garments, outfits: new OutfitRepository(c.db), planner: new PlannerRepository(c.db) };
    const before = await c.garments.count();
    const photo = async (_: string, id: string) => ({ path: `${ROOT}originals/${id}.png`, bytes: 1 });
    await addSample(repos, photo, '2026-05-10');
    await addSample(repos, photo, '2026-05-10');
    assert.equal(await c.garments.count(), before + SAMPLE_GARMENTS.length);
    const orphans = await removeSample(repos);
    assert.equal(orphans.length, SAMPLE_GARMENTS.length);
    assert.equal(await c.garments.count(), before);
    assert.equal(await hasSample(c.db), false);
  });

  await check('crop: always stays inside the photo and keeps at least a fifth', () => {
    let trim = NO_TRIM;
    for (let i = 0; i < 40; i++) trim = trimBy(trimBy(trim, 'left', 5), 'right', 5);
    assert.equal(trim.left + trim.right, 80);
    assert.equal(trimBy(NO_TRIM, 'top', -5).top, 0);
    const r = cropRect(999, 333, { top: 5, bottom: 15, left: 40, right: 40 });
    assert.ok(r.originX + r.width <= 999 && r.originY + r.height <= 333 && r.width > 0 && r.height > 0);
    assert.deepEqual(cropRect(100, 50, NO_TRIM), { originX: 0, originY: 0, width: 100, height: 50 });
  });

  const rowsOf = async (c: Ctx) => {
    const out: Record<string, unknown[]> = {};
    for (const t of BACKUP_TABLES) out[t] = (await c.db.getAllAsync(`SELECT * FROM ${t}`)).map((r) => JSON.stringify(r)).sort();
    return out;
  };

  await check('favourites and laundry: stored, filtered, and cleared by marking available', async () => {
    const { c } = await seeded();
    await c.garments.setFavorite('a', true, NOW);
    await c.garments.setLaundryMany(['b'], NOW);
    assert.deepEqual((await c.garments.query({ favoritesOnly: true })).map((g) => g.id), ['a']);
    assert.deepEqual((await c.garments.query({ laundryOnly: true })).map((g) => g.id), ['b']);
    assert.equal((await c.garments.getById('b'))?.available, 0);
    await c.garments.setAvailableMany(['b'], true, NOW);
    assert.equal((await c.garments.getById('b'))?.in_laundry, 0);
  });

  await check('collections: names reused, membership filters outfits, deleting keeps outfits', async () => {
    const { c } = await seeded();
    const collections = new CollectionRepository(c.db);
    const work = await collections.create('c1', ' Work ', NOW);
    assert.equal(await collections.create('c2', 'work', NOW), work);
    await assert.rejects(collections.create('c3', '   ', NOW));
    const first = (await c.outfits.list())[0]!.id;
    await collections.setMember(work, first, true);
    await collections.setMember(work, first, true);
    assert.equal((await collections.list())[0]!.outfit_count, 1);
    assert.deepEqual((await c.outfits.listSummaries({ collectionId: work })).map((o) => o.id), [first]);
    const outfits = await c.outfits.count();
    await collections.remove(work);
    assert.equal(await c.outfits.count(), outfits);
    assert.deepEqual(await collections.idsForOutfit(first), []);
  });

  await check('undo: deleting garments or an outfit can be reversed exactly', async () => {
    const { c } = await seeded();
    const collections = new CollectionRepository(c.db);
    const first = (await c.outfits.list())[0]!.id;
    await collections.setMember(await collections.create('c1', 'Work', NOW), first, true);
    await c.planner.setPlan('2026-05-01', first, NOW);
    await c.planner.markWorn('2026-05-02', first, 'n', NOW);
    const packing = new PackingRepository(c.db);
    await packing.create('packed-trip', { name: 'Sea', start_date: '2026-05-10', end_date: '2026-05-12', note: 'Sun' }, NOW);
    await packing.add('packed-trip', ['a', 'b'], NOW);
    await packing.setPacked('packed-trip', 'a', true);
    const before = await rowsOf(c);

    const restoreGarments = await snapshotGarments(c.db, ['a', 'b']);
    await c.garments.removeMany(['a', 'b']);
    await restoreGarments();
    assert.deepEqual(await rowsOf(c), before);

    const restoreOutfit = await snapshotOutfit(c.db, first);
    await c.outfits.remove(first);
    await restoreOutfit();
    assert.deepEqual(await rowsOf(c), before);

    const restorePacking = await snapshotPackingList(c.db, 'packed-trip');
    await packing.remove('packed-trip');
    await restorePacking();
    assert.deepEqual(await rowsOf(c), before);
  });

  await check('undo: skips links whose other side is gone, instead of failing', async () => {
    const { c } = await seeded();
    const first = (await c.outfits.list())[0]!.id;
    const restore = await snapshotGarments(c.db, ['a']);
    await c.garments.remove('a');
    await c.outfits.remove(first);
    await restore();
    assert.ok(await c.garments.getById('a'));
  });

  await check('merge restore: adds what is missing, never changes what is here, repeatable', async () => {
    const source = await seeded();
    const collections = new CollectionRepository(source.c.db);
    const first = (await source.c.outfits.list())[0]!.id;
    await collections.setMember(await collections.create('c1', 'Work', NOW), first, true);
    await source.c.planner.markWorn('2026-06-01', first, 'from backup', NOW);
    await source.c.garments.update('b', { purchase_price_cents: 9_900, purchase_currency: 'USD' }, NOW);
    const sourcePacking = new PackingRepository(source.c.db);
    await sourcePacking.create('trip', { name: 'Lisbon', start_date: '2026-07-01', end_date: '2026-07-05', note: '' }, NOW);
    await sourcePacking.add('trip', ['a'], NOW);
    await sourcePacking.setPacked('trip', 'a', true);
    const { bytes } = await backupOf(source.c, source.mem.files);

    const target = await freshDb();
    const files = memoryFiles();
    await garment(target, 'a', { name: 'mine' });
    await garment(target, 'only-here');
    await new CollectionRepository(target.db).create('other', 'work', NOW);
    const added = await mergeBackup(target.db, files.files, reader(bytes), ROOT, '1');
    assert.equal((await target.garments.getById('a'))?.name, 'mine');
    assert.ok(await target.garments.getById('only-here'));
    assert.equal((await target.garments.getById('b'))?.purchase_price_cents, 9_900, 'purchase fields merge with the garment');
    assert.equal(added.garments, (await source.c.garments.count()) - 1);
    assert.equal(added.outfits, await source.c.outfits.count());
    assert.equal((await new CollectionRepository(target.db).list()).length, 1);
    assert.deepEqual(await new CollectionRepository(target.db).idsForOutfit(first), ['other']);
    assert.equal(added.packingLists, 1, 'the trip list comes across with its clothes');
    const targetTrip = await new PackingRepository(target.db).get('trip');
    assert.deepEqual([targetTrip?.items.length, targetTrip?.items[0]?.packed], [1, true], 'ticks come across too');
    assert.ok(files.map.size > 0 || added.garments === 0);
    for (const g of await target.garments.list(-1)) {
      if (g.image_path?.startsWith(ROOT + 'restored-1/') && !g.image_path.includes('missing')) assert.ok(files.map.has(g.image_path), g.id);
    }
    const once = await rowsOf(target);
    const again = await mergeBackup(target.db, files.files, reader(bytes), ROOT, '2');
    assert.deepEqual(again, { garments: 0, outfits: 0, photos: 0, wears: 0, packingLists: 0 });
    assert.deepEqual(await rowsOf(target), once);
    assert.ok(![...files.map.keys()].some((k) => k.includes('restored-2/')));
  });

  const sink = () => {
    const parts: Uint8Array[] = [];
    return { writer: { write: async (b: Uint8Array) => void parts.push(b.slice()) } as ByteWriter, bytes: () => new Uint8Array(Buffer.concat(parts)) };
  };
  await check('backup: an older backup without collections still restores', async () => {
    const { c, mem } = await seeded();
    await c.db.execAsync('DELETE FROM collection_outfits; DELETE FROM collections;');
    const { bytes } = await backupOf(c, mem.files);
    const inspected = await inspectBackup(reader(bytes));
    const old = { ...inspected.data } as Record<string, unknown>;
    delete old.collections;
    delete old.collection_outfits;
    const manifest = { ...inspected.manifest, schemaVersion: 5, counts: { ...inspected.manifest.counts } };
    delete manifest.counts.collections;
    delete manifest.counts.collection_outfits;
    const out = sink();
    const zip = new ZipWriter(out.writer);
    for (const a of manifest.assets) await zip.add(a.name, await readZipEntry(reader(bytes), inspected.entries.get(a.name)!));
    await zip.add('data.json', new TextEncoder().encode(JSON.stringify(old)));
    await zip.add('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
    await zip.finish();
    assert.deepEqual((await inspectBackup(reader(out.bytes()))).data.collections, []);
  });

  const encrypt = async (plain: Uint8Array, password: string, step = 700_001) => {
    const out = sink();
    // logN 4 keeps the test fast; the app uses the default.
    const writer = await encryptingWriter(out.writer, password, (n) => new Uint8Array(randomBytes(n)), 4);
    for (let at = 0; at < plain.length; at += step) await writer.write(plain.subarray(at, at + step));
    await writer.finish();
    return out.bytes();
  };

  await check('encryption: round trips across chunk edges and random access', async () => {
    const MB = 1 << 20;
    for (const size of [1, 100, MB - 1, MB, MB + 1, 2 * MB + 5]) {
      const plain = new Uint8Array(randomBytes(size));
      const sealed = await encrypt(plain, 'correct horse');
      assert.ok(await isEncrypted(reader(sealed)));
      const r = await decryptingReader(reader(sealed), 'correct horse');
      assert.equal(r.size, size);
      assert.ok(Buffer.from(await r.read(0, size)).equals(Buffer.from(plain)), `size ${size}`);
      const from = Math.max(0, size - 70);
      assert.ok(Buffer.from(await r.read(from, 70)).equals(Buffer.from(plain.subarray(from))));
    }
  });

  await check('encryption: wrong password, tampering, truncation and short passwords are rejected', async () => {
    const plain = new Uint8Array(randomBytes((1 << 21) + 10));
    const sealed = await encrypt(plain, 'correct horse');
    await assert.rejects(decryptingReader(reader(sealed), 'wrong password'), /Wrong password/);
    await assert.rejects(decryptingReader(reader(sealed.subarray(0, 41 + (1 << 20) + 16)), 'correct horse'));
    await assert.rejects(decryptingReader(reader(sealed.subarray(0, sealed.length - 1)), 'correct horse'));
    const flipped = sealed.slice();
    flipped[41 + (1 << 20) + 40]! ^= 1;
    await assert.rejects(async () => (await decryptingReader(reader(flipped), 'correct horse')).read(0, plain.length));
    await assert.rejects(encrypt(plain, 'short'), /at least/);
    assert.equal(await isEncrypted(reader(new TextEncoder().encode('PK\u0003\u0004 plain zip'.repeat(10)))), false);
  });

  await check('encryption: a whole backup restores through the decrypting reader', async () => {
    const { c, mem } = await seeded();
    const { bytes } = await backupOf(c, mem.files);
    const sealed = await encrypt(bytes, 'correct horse', 97);
    assert.ok(!Buffer.from(sealed).includes(Buffer.from('manifest.json')));
    const target = await freshDb();
    await restoreBackup(target.db, memoryFiles().files, await decryptingReader(reader(sealed), 'correct horse'), ROOT, '3');
    assert.equal(await target.garments.count(), await c.garments.count());
  });

  await check('backup reminder: nudges only when there is data and it is old or absent', () => {
    const now = new Date('2026-03-01T12:00:00Z');
    assert.deepEqual(backupStatus(null, now, false), { label: 'Never backed up', due: false });
    assert.equal(backupStatus(null, now, true).due, true);
    assert.equal(backupStatus('2026-02-28T12:00:00Z', now, true).label, 'Last backup 1 day ago');
    assert.equal(backupStatus('2026-01-30T12:00:00Z', now, true).due, true);
    assert.equal(backupStatus('2026-01-31T12:00:00Z', now, true).due, false);
  });

  await check('look layout: clothes lead, shoes and accessories sit beside, overflow counted', () => {
    const ids = (macros: number[]) => {
      const r = arrangeLook(macros, (m) => m);
      return [r.main, r.side, r.more];
    };
    assert.deepEqual(ids([6, 2, 1, 3, 7]), [[3, 1, 2], [6, 7], 0]);
    assert.deepEqual(ids([6, 7]), [[6, 7], [], 0]);
    assert.deepEqual(ids([1, 1, 1, 1, 1, 7, 7, 7, 7]), [[1, 1, 1, 1], [7, 7, 7], 2]);
  });

  await check('dates typed on a number pad get their dashes, and deleting still works', () => {
    assert.equal(formatDateInput('20260107'), '2026-01-07');
    assert.equal(formatDateInput('2026-01-07'), '2026-01-07');
    assert.equal(formatDateInput('2026-01-0'), '2026-01-0');
    assert.equal(formatDateInput('2026-'), '2026');
  });

  await check('release signing: applied to the release build only, loudly refused if the file changes shape', () => {
    const gradle = [
      '    signingConfigs {', '        debug {', '        }', '    }', '    buildTypes {',
      '        debug {', '            signingConfig signingConfigs.debug', '        }',
      '        release {', '            signingConfig signingConfigs.debug', '        }', '    }',
    ].join('\n');
    const out: string = addReleaseSigning(gradle);
    assert.match(out, /storeFile file\(findProperty\('THWEAR_STORE_FILE'\)\)/);
    assert.match(out, /release \{\n\s*signingConfig findProperty\('THWEAR_STORE_FILE'\) \? signingConfigs\.release/);
    assert.match(out.slice(out.indexOf('buildTypes')), /debug \{\n\s*signingConfig signingConfigs\.debug/);
    assert.throws(() => addReleaseSigning('android {}'));
  });

  const mk = (c: Ctx, id: string, class_id: number, created = NOW) =>
    c.garments.create({ id, class_id, name: id, color: 'Navy', created_at: created, updated_at: created });

  await check('retiring hides a garment everywhere it is counted, keeps its history, and can be undone', async () => {
    const c = await freshDb();
    await mk(c, 'top', 101);
    await mk(c, 'jeans', 201);
    await c.garments.setAttributes('top', { brand: 'Acme', size: 'M', pattern: 'Striped' });
    await c.planner.addToDay('2026-03-01', 'top', NOW);
    assert.equal((await c.garments.query({ size: 'm' })).length, 1);
    assert.equal((await c.garments.query({ search: 'strip' })).length, 1);

    await c.garments.retire('top', 'Sold', NOW);
    assert.equal(await c.garments.count(), 1);
    assert.deepEqual((await c.garments.list()).map((g) => g.id), ['jeans']);
    assert.deepEqual((await c.garments.query()).map((g) => g.id), ['jeans']);
    assert.deepEqual((await c.garments.query({ retired: true })).map((g) => g.id), ['top']);
    assert.equal((await c.garments.similar(101, 'navy')).length, 0);
    assert.equal((await c.garments.search('top')).length, 0);
    assert.equal((await c.garments.countByMacro()).reduce((n, m) => n + m.n, 0), 1);
    assert.deepEqual((await c.garments.filterOptions()).brands, []);
    const stats = await loadInsights(c.db, 5, '2026-03-02');
    assert.equal(stats.garments, 1);
    assert.equal(stats.mostWorn.length, 0);
    assert.deepEqual(await c.planner.wornGarmentIds('2026-03-01'), ['top']);

    await c.garments.unretire('top', NOW);
    assert.equal(await c.garments.count(), 2);
    assert.deepEqual((await c.garments.similar(101, ' NAVY ')).map((g) => g.id), ['top']);
  });

  await check('adding to a day only ever appends, and auto-laundry is opt-in and only for today', async () => {
    const c = await freshDb();
    await mk(c, 'a', 101);
    await mk(c, 'b', 201);
    await c.planner.addToDay('2026-03-01', 'a', NOW);
    await c.planner.addToDay('2026-03-01', 'b', NOW);
    await c.planner.addToDay('2026-03-01', 'b', NOW);
    assert.deepEqual((await c.planner.wornGarmentIds('2026-03-01')).sort(), ['a', 'b']);
    assert.equal((await c.planner.wornBetween('2026-03-01', '2026-03-01'))[0]!.outfit_name, 'a + 1 more');
    // Recording the same outfit again keeps the pieces added on top of it.
    await c.outfits.create({ id: 'o', name: 'o', notes: null, occasion: null, created_at: NOW, updated_at: NOW }, ['a', 'b']);
    await mk(c, 'jacket', 301);
    await c.planner.markWorn('2026-02-01', 'o', null, NOW);
    await c.planner.addToDay('2026-02-01', 'jacket', NOW);
    await c.planner.markWorn('2026-02-01', 'o', null, NOW, { replace: false });
    assert.equal((await c.planner.wornGarmentIds('2026-02-01')).length, 3);
    await launderWorn(c, '2026-03-01', '2026-03-01', NOW);
    assert.equal((await c.garments.query({ laundryOnly: true })).length, 0);
    await c.prefs.set('auto_laundry', 'true');
    await launderWorn(c, '2026-03-01', '2026-03-02', NOW);
    assert.equal((await c.garments.query({ laundryOnly: true })).length, 0);
    await launderWorn(c, '2026-03-01', '2026-03-01', NOW, ['a']);
    assert.deepEqual((await c.garments.query({ laundryOnly: true })).map((g) => g.id), ['a']);
  });

  await check('copying a week keeps days already planned; clearing leaves the wear record', async () => {
    const c = await freshDb();
    await mk(c, 'a', 101);
    await mk(c, 'b', 201);
    for (const id of ['o1', 'o2']) await c.outfits.create({ id, name: id, notes: null, occasion: null, created_at: NOW, updated_at: NOW }, ['a', 'b']);
    await c.planner.setPlan('2026-03-02', 'o1', NOW);
    await c.planner.setPlan('2026-03-04', 'o1', NOW);
    await c.planner.setPlan('2026-03-11', 'o2', NOW);
    assert.equal(await c.planner.copyWeek('2026-03-02', '2026-03-09', NOW), 1);
    const week = await c.planner.plansBetween('2026-03-09', '2026-03-15');
    assert.deepEqual(week.map((p) => [p.date, p.outfit_id]), [['2026-03-09', 'o1'], ['2026-03-11', 'o2']]);
    await c.planner.markWorn('2026-03-09', 'o1', null, NOW);
    await c.planner.clearPlans('2026-03-09', '2026-03-15');
    assert.equal((await c.planner.plansBetween('2026-03-09', '2026-03-15')).length, 0);
    assert.equal((await c.planner.wornGarmentIds('2026-03-09')).length, 2);
  });

  await check('insights: 90-day use, streak, month, spend by year and brands', async () => {
    const c = await freshDb();
    await mk(c, 'a', 101);
    await mk(c, 'b', 201);
    await c.garments.update('a', { purchase_date: '2025-05-01', purchase_price_cents: 1000, purchase_currency: 'USD' }, NOW);
    await c.garments.update('b', { purchase_date: '2025-09-01', purchase_price_cents: 500, purchase_currency: 'INR' }, NOW);
    await c.garments.setAttributes('a', { brand: 'Acme' });
    await c.garments.setAttributes('b', { brand: 'acme' });
    for (const d of ['2025-10-01', '2026-03-08', '2026-03-09']) await c.planner.addToDay(d, 'a', NOW);
    const s = await loadInsights(c.db, 5, '2026-03-10');
    assert.deepEqual([s.wornRecently, s.streak, s.daysThisMonth], [1, 2, 2]);
    assert.equal((await loadInsights(c.db, 5, '2026-03-12')).streak, 0);
    assert.deepEqual(s.spendByYear.map((y) => [y.year, y.currency, y.cents]), [['2025', 'USD', 1000], ['2025', 'INR', 500]]);
    assert.deepEqual(s.brands.map((x) => x.n), [2]);
  });

  await check('unworn: never-worn first, then longest ago; recent additions and recent wears are left out', async () => {
    const c = await freshDb();
    await mk(c, 'never', 101);
    await mk(c, 'old', 201);
    await mk(c, 'fresh', 101);
    await mk(c, 'brandnew', 101, '2026-03-01T00:00:00.000Z');
    await c.planner.addToDay('2025-01-01', 'old', NOW);
    await c.planner.addToDay('2026-03-01', 'fresh', NOW);
    assert.deepEqual((await c.garments.unworn('2026-02-01', '2026-01-01')).map((g) => g.id), ['never', 'old']);
    assert.equal((await c.planner.lastWornByGarment()).get('fresh'), '2026-03-01');
  });

  await check('wishlist and retirement survive backup and merge; duplicated packing lists start unticked', async () => {
    const c = await freshDb();
    const wishes = new WishlistRepository(c.db);
    await mk(c, 'a', 101);
    await c.garments.retire('a', 'Donated', NOW);
    await wishes.add({ id: 'w', name: ' Linen shirt ', class_id: 101, color: 'White', price_cents: 3000, currency: 'USD', note: null, created_at: NOW });
    await assert.rejects(wishes.add({ id: 'x', name: ' ', class_id: null, color: null, price_cents: null, currency: null, note: null, created_at: NOW }));
    assert.equal((await wishes.get('w'))?.name, 'Linen shirt');
    assert.ok((BACKUP_TABLES as readonly string[]).includes('wishlist'));

    await mk(c, 'b', 201);
    const packing = new PackingRepository(c.db);
    await packing.create('p', { name: 'Goa', start_date: '2026-04-01', end_date: '', note: 'beach' }, NOW);
    await packing.add('p', ['b'], NOW);
    await packing.setPacked('p', 'b', true);
    await packing.duplicate('p', 'p2', NOW);
    const copy = (await packing.get('p2'))!;
    assert.deepEqual([copy.list.name, copy.list.start_date, copy.items.length, !!copy.items[0]!.packed], ['Goa (copy)', null, 1, false]);
    // The retired piece cannot be packed, and a piece retired later leaves the list's counts.
    assert.equal(await packing.add('p', ['a'], NOW), 0);
    await c.garments.retire('b', 'Sold', NOW);
    const after = (await packing.get('p'))!;
    assert.deepEqual([after.items.length, after.list.item_count, after.list.packed_count], [0, 0, 0]);
  });

  console.log(`\nFEATURE CHECKS PASSED: ${passed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
