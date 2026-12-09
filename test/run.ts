/* Data-layer + logic tests. Run: NODE_OPTIONS=--experimental-sqlite npx --yes tsx test/run.ts */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NodeSqliteDB } from './nodeSqliteAdapter';
import { migrate, MIGRATIONS } from '../src/db/migrations';
import { seedTaxonomy, MACRO_CATEGORIES, ALL_CLASSES } from '../src/taxonomy/taxonomy';
import { IngestionRepository } from '../src/features/ingestion/repository';
import { GarmentRepository } from '../src/features/garments/repository';
import { OutfitRepository } from '../src/features/outfits/repository';
import { PreferencesRepository } from '../src/features/preferences/repository';
import { IngestionService } from '../src/features/ingestion/service';
import type { ImageStore, ImportItem } from '../src/features/ingestion/service';
import { LEGACY_INGESTION_PROVIDER, LEGACY_INGESTION_STATUS } from '../src/features/ingestion/types';
import { validateOutfit } from '../src/features/outfits/validation';
import { validateGarment } from '../src/features/garments/validation';
import { garmentLabel } from '../src/features/garments/display';
import { garmentEditChanges, garmentEditForm, validateGarmentEdit, type GarmentEditForm } from '../src/features/garments/edit';
import { parsePriceToCents, centsToPriceText, formatMoney, isIsoDate, normalizeCurrency, isValidCurrencyText } from '../src/features/garments/money';
import type { Garment } from '../src/features/garments/types';
import { newId, nowIso } from '../src/services/ids';
import { pushCapturedPhotos, drainCapturedPhotos, clearCapturedPhotos, pendingCaptureCount } from '../src/features/ingestion/cameraBuffer';

/**
 * A fake local image store: records every saved/deleted path so the ingestion orchestration can be
 * verified off-device. `beforeReturn` runs after a copy is recorded but before `saveOriginal` returns
 * — used to simulate a UNIQUE-hash race by inserting a conflicting row mid-copy. Paths embed the uri
 * so a fake detector can decide per-photo behaviour from the imagePath alone.
 */
function makeFakeStore(beforeReturn?: (uri: string, id: string, path: string) => Promise<void>) {
  const saved = new Set<string>();
  const deleted: string[] = [];
  let failSaveFor: string | null = null;
  const store: ImageStore = {
    async ensureDirs() {},
    async saveOriginal(uri: string, id: string) {
      if (failSaveFor === uri) throw new Error('disk full');
      const path = `/fake/${id}__${encodeURIComponent(uri)}.jpg`;
      saved.add(path);
      if (beforeReturn) await beforeReturn(uri, id, path);
      return { path, bytes: 2048 };
    },
    async deleteFile(path: string) {
      deleted.push(path);
      saved.delete(path);
    },
  };
  return {
    store,
    saved,
    deleted,
    setFailSaveFor(uri: string | null) {
      failSaveFor = uri;
    },
  };
}

const item = (uri: string): ImportItem => ({ uri, source: 'gallery', width: 10, height: 10 });

let passed = 0;
const log: string[] = [];
function ok(name: string, cond: boolean) {
  if (!cond) throw new Error('FAIL: ' + name);
  passed++;
  log.push('ok - ' + name);
}

async function main() {
  const db = new NodeSqliteDB();

  const latest = Math.max(...MIGRATIONS.map((m) => m.version));
  ok('migrate applies to latest version', (await migrate(db)) === latest);
  ok('migrate is idempotent', (await migrate(db)) === latest);

  await seedTaxonomy(db);
  await seedTaxonomy(db); // idempotent
  const mc = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM macro_categories');
  ok('7 macro categories seeded', mc?.n === 7 && mc?.n === MACRO_CATEGORIES.length);
  const gc = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM garment_classes');
  ok('69 classes seeded (66 + 3 special)', gc?.n === 69 && gc?.n === ALL_CLASSES.length);

  const ing = new IngestionRepository(db);
  const common = {
    image_id: newId(),
    source: 'gallery' as const,
    original_path: '/x.jpg',
    created_at: nowIso(),
  };
  ok('first ingestion insert succeeds', (await ing.insert({ id: newId(), content_hash: 'HASH1', ...common })) === true);
  ok('duplicate content_hash rejected (no double import)', (await ing.insert({ id: newId(), content_hash: 'HASH1', ...common })) === false);
  ok('existsByHash true', await ing.existsByHash('HASH1'));
  ok('distinct hash imports', (await ing.insert({ id: newId(), content_hash: 'HASH2', ...common })) === true);
  ok('ingestion count = 2', (await ing.count()) === 2);
  const legacy = await db.getAllAsync<{ detection_provider: string; detection_status: string }>(
    'SELECT detection_provider, detection_status FROM ingestion_records',
  );
  ok(
    'manual import writes the legacy columns without a detector',
    legacy.length === 2 &&
      legacy.every(
        (r) => r.detection_provider === LEGACY_INGESTION_PROVIDER && r.detection_status === LEGACY_INGESTION_STATUS,
      ),
  );

  // Image/DB consistency: the ingestion record and its image_metadata row are written in one
  // transaction, so a failing metadata insert must roll back the ingestion row — no half-written import.
  const beforeTx = await ing.count();
  let txThrew = false;
  try {
    await db.withTransactionAsync(async () => {
      await ing.insert({ id: newId(), content_hash: 'HASH_TX', ...common });
      // NOT NULL violation on image_metadata.path forces the whole transaction to roll back.
      await db.runAsync(
        `INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, created_at)
         VALUES (?, 'ingestion', ?, ?, 'original', ?)`,
        [newId(), newId(), null, nowIso()],
      );
    });
  } catch {
    txThrew = true;
  }
  ok('atomic import: failing image_metadata insert throws', txThrew);
  ok('atomic import: ingestion row rolled back (no orphan record)', (await ing.count()) === beforeTx);
  ok('atomic import: no half-written content_hash remains', (await ing.existsByHash('HASH_TX')) === false);

  // Happy path: a committed transaction persists BOTH rows together.
  const okTxId = newId();
  await db.withTransactionAsync(async () => {
    await ing.insert({ id: okTxId, content_hash: 'HASH_TX_OK', ...common });
    await db.runAsync(
      `INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, created_at)
       VALUES (?, 'ingestion', ?, ?, 'original', ?)`,
      [newId(), okTxId, '/stored/x.jpg', nowIso()],
    );
  });
  ok('atomic import: committed transaction persists the ingestion row', (await ing.existsByHash('HASH_TX_OK')) === true);
  const meta = await db.getFirstAsync<{ n: number }>(
    "SELECT COUNT(*) AS n FROM image_metadata WHERE owner_type = 'ingestion' AND owner_id = ?",
    [okTxId],
  );
  ok('atomic import: committed transaction persists image_metadata', (meta?.n ?? 0) === 1);

  const gr = new GarmentRepository(db);
  const gid = newId();
  await gr.create({ id: gid, class_id: 101, name: 'Blue Tee', color: 'blue', created_at: nowIso(), updated_at: nowIso() });
  ok('garment created', (await gr.getById(gid))?.name === 'Blue Tee');
  await gr.update(gid, { color: 'navy', available: 0 }, nowIso());
  const g2 = await gr.getById(gid);
  ok('garment update (color + availability)', g2?.color === 'navy' && g2?.available === 0);
  ok('search matches by class name (tee->t_shirt? by name)', (await gr.search('Blue')).length === 1);
  const byMacro = await gr.countByMacro();
  ok('countByMacro upperwear=1', byMacro.find((x) => x.macro_category_id === 1)?.n === 1);

  const gid2 = newId();
  await gr.create({ id: gid2, class_id: 201, name: 'Jeans', created_at: nowIso(), updated_at: nowIso() });

  ok('validateOutfit ok (2 garments + name)', validateOutfit({ name: 'Casual', garmentIds: [gid, gid2] }).ok);
  const bad = validateOutfit({ name: '', garmentIds: [gid] });
  ok('validateOutfit flags empty name + <2 garments', !bad.ok && bad.errors.length >= 2);
  ok('validateOutfit flags duplicate garment', !validateOutfit({ name: 'x', garmentIds: [gid, gid] }).ok);

  const outf = new OutfitRepository(db);
  const oid = newId();
  await outf.create({ id: oid, name: 'Casual', occasion: 'Casual', created_at: nowIso(), updated_at: nowIso() }, [gid, gid2]);
  const createdOutfit = await outf.getWithGarments(oid);
  ok('outfit created with 2 garments', createdOutfit?.garments.length === 2);
  ok('outfit stores its occasion', createdOutfit?.occasion === 'Casual');
  await gr.remove(gid2);
  ok('ON DELETE CASCADE removes outfit link when garment deleted', (await outf.getWithGarments(oid))?.garments.length === 1);

  // Outfit editing: add a garment to an existing outfit, edit its name/notes, then remove the garment.
  const gid3 = newId();
  await gr.create({ id: gid3, class_id: 301, name: 'Jacket', created_at: nowIso(), updated_at: nowIso() });
  await outf.addGarment(oid, gid3, nowIso());
  ok('addGarment attaches a garment to an existing outfit', (await outf.getWithGarments(oid))?.garments.length === 2);
  await outf.addGarment(oid, gid3, nowIso());
  ok('addGarment is idempotent (no duplicate link)', (await outf.getWithGarments(oid))?.garments.length === 2);
  await outf.updateMeta(oid, 'Smart casual', 'For the office', 'Work', nowIso());
  const edited = await outf.getWithGarments(oid);
  ok('updateMeta updates name + notes + occasion', edited?.name === 'Smart casual' && edited?.notes === 'For the office' && edited?.occasion === 'Work');
  await outf.updateMeta(oid, 'Smart casual', null, null, nowIso());
  const cleared = await outf.getWithGarments(oid);
  ok('updateMeta clears notes + occasion to null', cleared?.notes === null && cleared?.occasion === null);
  await outf.removeGarment(oid, gid3, nowIso());
  ok('removeGarment detaches a garment (garment itself kept)', (await outf.getWithGarments(oid))?.garments.length === 1 && (await gr.getById(gid3)) !== null);

  // Image cleanup on delete: a manually-added garment owns its copied image file (returned so the
  // caller can delete it); a garment created from an import only references the ingestion original,
  // so that shared file is NOT returned; a garment with no image returns nothing.
  const ownedId = newId();
  await gr.create({ id: ownedId, name: 'Owned', image_path: '/wardrobe/originals/owned.jpg', created_at: nowIso(), updated_at: nowIso() });
  ok('removeWithImage returns the owned file for a manual garment', (await gr.removeWithImage(ownedId)).orphanImagePath === '/wardrobe/originals/owned.jpg');

  const ingId = newId();
  await ing.insert({ id: ingId, content_hash: 'HASH_IMPORTED', ...common });
  const importedId = newId();
  await gr.create({ id: importedId, name: 'From import', image_path: `/wardrobe/originals/${ingId}.jpg`, ingestion_id: ingId, created_at: nowIso(), updated_at: nowIso() });
  ok('removeWithImage keeps the shared file for an import-linked garment', (await gr.removeWithImage(importedId)).orphanImagePath === null);

  const noImgId = newId();
  await gr.create({ id: noImgId, name: 'No image', created_at: nowIso(), updated_at: nowIso() });
  ok('removeWithImage returns null when the garment has no image', (await gr.removeWithImage(noImgId)).orphanImagePath === null);

  // --- Storage accounting (migration v2): summed from the DB, not a per-file filesystem walk. ---
  // Isolated DB so the sums are exact. Imported originals are owned by ingestion records (never
  // deleted); manually-added originals by their garment; import-linked garments only reference an
  // import original and must NOT be counted again.
  const sdb = new NodeSqliteDB();
  ok('migrations apply to the latest version (garments.bytes present)', (await migrate(sdb)) === latest && latest >= 2);
  const sIng = new IngestionRepository(sdb);
  const sGr = new GarmentRepository(sdb);
  const sCommon = { ...common };

  ok('empty wardrobe: both storage sums are 0', (await sIng.totalOriginalBytes()) === 0 && (await sGr.totalOwnedImageBytes()) === 0);

  await sIng.insert({ id: newId(), content_hash: 'S1', ...sCommon, bytes: 1000 });
  await sIng.insert({ id: newId(), content_hash: 'S2', ...sCommon, bytes: 500 });
  ok('imported originals sum by recorded bytes', (await sIng.totalOriginalBytes()) === 1500);

  const manualId = newId();
  await sGr.create({ id: manualId, name: 'Manual', image_path: '/o/m.jpg', bytes: 300, created_at: nowIso(), updated_at: nowIso() });
  ok('a manual garment photo counts toward owned bytes', (await sGr.totalOwnedImageBytes()) === 300);

  const srcIng = newId();
  await sIng.insert({ id: srcIng, content_hash: 'S3', ...sCommon, bytes: 999 });
  await sGr.create({ id: newId(), name: 'Linked', image_path: `/o/${srcIng}.jpg`, ingestion_id: srcIng, bytes: null, created_at: nowIso(), updated_at: nowIso() });
  ok('import-linked garment is excluded from owned bytes (no double count)', (await sGr.totalOwnedImageBytes()) === 300);
  ok('total storage = imported originals + owned originals', (await sIng.totalOriginalBytes()) + (await sGr.totalOwnedImageBytes()) === 999 + 1500 + 300);

  await sGr.removeWithImage(manualId);
  ok('deleting a manual garment drops its bytes from the sum (self-syncing)', (await sGr.totalOwnedImageBytes()) === 0);

  const pr = new PreferencesRepository(db);
  await pr.set('theme', 'dark');
  await pr.set('theme', 'light');
  ok('preferences upsert (last write wins)', (await pr.get('theme')) === 'light');

  // confirm_imports preference: unset reads back as null (the import flow treats null as "confirm"),
  // and an explicit choice persists — this is what survives an app restart.
  ok('confirm_imports unset returns null (caller defaults to confirm)', (await pr.get('confirm_imports')) === null);
  await pr.set('confirm_imports', 'false');
  ok('confirm_imports persists an explicit false', (await pr.get('confirm_imports')) === 'false');
  await pr.set('confirm_imports', 'true');
  ok('confirm_imports can be turned back on', (await pr.get('confirm_imports')) === 'true');

  // Camera hand-off buffer (feeds the full-screen camera's captures into the review grid)
  clearCapturedPhotos();
  ok('camera buffer starts empty', pendingCaptureCount() === 0 && drainCapturedPhotos().length === 0);
  pushCapturedPhotos([{ uri: 'file://a.jpg', width: 100, height: 200, source: 'camera' }]);
  pushCapturedPhotos([
    { uri: 'file://b.jpg', width: null, height: null, source: 'camera' },
    { uri: 'file://c.jpg', width: 10, height: 10, source: 'camera' },
  ]);
  ok('camera buffer accumulates across pushes', pendingCaptureCount() === 3);
  const drained = drainCapturedPhotos();
  ok('drain returns all captured photos in order', drained.length === 3 && drained[0]?.uri === 'file://a.jpg' && drained[2]?.uri === 'file://c.jpg');
  ok('drain empties the buffer (no re-import on next focus)', pendingCaptureCount() === 0 && drainCapturedPhotos().length === 0);
  pushCapturedPhotos([]);
  ok('pushing an empty session is a no-op', pendingCaptureCount() === 0);

  // --- IngestionService orchestration (Phase 1 reliability) -----------------------------------
  // The full import pipeline — hash -> dedupe -> copy -> detect -> persist, per-photo and
  // independently committed — verified off-device via injected fakes (fake image store + hash).
  // This is the layer the UI depends on and was previously untested.
  const svcDeps = (store: ImageStore) => ({ hashFile: async (uri: string) => 'H:' + uri, images: store });

  {
    const sdb = new NodeSqliteDB();
    await migrate(sdb);
    const fake = makeFakeStore();
    const svc = new IngestionService(sdb, svcDeps(fake.store));
    const sIng = new IngestionRepository(sdb);
    const sum = await svc.importBatch([item('file://a'), item('file://b')]);
    ok('service: both distinct photos imported', sum.imported === 2 && sum.duplicates === 0 && sum.failed === 0);
    ok('service: ingestion count matches imports', (await sIng.count()) === 2);
    ok('service: an original file was stored per import', fake.saved.size === 2);
    const metaN = await sdb.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM image_metadata WHERE owner_type = 'ingestion'",
    );
    ok('service: an image_metadata row is written per import', (metaN?.n ?? 0) === 2);
    ok('service: results are one-per-item in order', sum.results.length === 2 && sum.results[0]?.outcome === 'imported');

    // Duplicate detection: re-importing the same photo is skipped (content_hash UNIQUE), nothing lost.
    const dup = await svc.importBatch([item('file://a')]);
    ok('service: re-importing the same photo is a duplicate', dup.duplicates === 1 && dup.imported === 0);
    ok('service: duplicate import adds no new rows', (await sIng.count()) === 2);
    ok('service: no file copied for a pre-hash duplicate', fake.saved.size === 2);
  }

  {
    // Partial failure: one photo cannot be copied (disk full). That photo must fail WITHOUT losing
    // the others, and no file may be left behind.
    const sdb = new NodeSqliteDB();
    await migrate(sdb);
    const fake = makeFakeStore();
    const svc = new IngestionService(sdb, svcDeps(fake.store));
    const sIng = new IngestionRepository(sdb);
    fake.setFailSaveFor('file://bad');
    const sum = await svc.importBatch([item('file://good'), item('file://bad')]);
    ok('service: good photo imports while bad one fails', sum.imported === 1 && sum.failed === 1);
    ok(
      'service: failure is reported against the exact photo',
      sum.results.find((r) => r.uri === 'file://bad')?.error?.includes('disk full') === true,
    );
    ok('service: only the successful photo is persisted', (await sIng.count()) === 1);
    ok('service: nothing is written for the failed copy', fake.saved.size === 1 && fake.deleted.length === 0);

    // Retry once the disk problem is gone: only the failed photo is retried and imports cleanly.
    fake.setFailSaveFor(null);
    const retry = await svc.importBatch([item('file://bad')]);
    ok('service: retrying the failed photo imports it', retry.imported === 1 && retry.failed === 0);
    ok('service: retry brings the count up to both photos', (await sIng.count()) === 2);
  }

  {
    // A failure AFTER the copy (the database write fails) must delete the just-copied orphan and
    // leave no ingestion row — a failed import must not leak bytes onto the device.
    const sdb = new NodeSqliteDB();
    await migrate(sdb);
    await sdb.execAsync('ALTER TABLE image_metadata RENAME TO image_metadata_off');
    const fake = makeFakeStore();
    const svc = new IngestionService(sdb, svcDeps(fake.store));
    const sum = await svc.importBatch([item('file://orphan')]);
    ok('service: a post-copy failure is reported', sum.failed === 1 && sum.imported === 0);
    ok('service: a post-copy failure leaves no ingestion row', (await new IngestionRepository(sdb).count()) === 0);
    ok('service: the orphaned copy is deleted from disk', fake.deleted.length === 1 && fake.saved.size === 0);
  }

  {
    // Race on the UNIQUE content_hash: a conflicting row is inserted DURING the copy (after the
    // existsByHash check passed), so the INSERT OR IGNORE finds a duplicate. The photo must be
    // counted as a duplicate and its now-redundant copy deleted — never a half-written/orphaned state.
    const sdb = new NodeSqliteDB();
    await migrate(sdb);
    const sIng = new IngestionRepository(sdb);
    const raceCommon = {
      image_id: newId(), source: 'gallery' as const, original_path: '/pre.jpg', created_at: nowIso(),
    };
    const fake = makeFakeStore(async (uri) => {
      // Simulate another import winning the race: insert the same content_hash mid-copy.
      await sIng.insert({ id: newId(), content_hash: 'H:' + uri, ...raceCommon });
    });
    const svc = new IngestionService(sdb, svcDeps(fake.store));
    const sum = await svc.importBatch([item('file://race')]);
    ok('service: lost-race photo is counted as a duplicate', sum.duplicates === 1 && sum.imported === 0);
    ok('service: lost-race copy is deleted (no orphan)', fake.deleted.length === 1 && fake.saved.size === 0);
    ok('service: only the winning row exists', (await sIng.count()) === 1);
  }

  {
    // Count consistency: Home, Profile and History all read the SAME authoritative source,
    // IngestionRepository.count(). After importing N distinct photos it equals N and equals the
    // summary — so the three screens can never diverge (the "2 vs 3" class of bug cannot occur).
    const sdb = new NodeSqliteDB();
    await migrate(sdb);
    const fake = makeFakeStore();
    const svc = new IngestionService(sdb, svcDeps(fake.store));
    const sIng = new IngestionRepository(sdb);
    const sum = await svc.importBatch([item('file://1'), item('file://2'), item('file://3')]);
    const authoritative = await sIng.count();
    ok('service: authoritative count equals imports (single source of truth)', authoritative === 3 && authoritative === sum.imported);
  }

  // --- Garment attributes: brand / material / season (Phase 2) --------------------------------
  // The garment_attributes table backs structured attributes. createWithAttributes writes them
  // atomically; getAttributes reads them back; setAttributes upserts by key and clears blanks.
  {
    const adb = new NodeSqliteDB();
    await migrate(adb);
    await seedTaxonomy(adb);
    const agr = new GarmentRepository(adb);
    const aid = newId();
    await agr.createWithAttributes(
      { id: aid, class_id: 101, name: 'Wool Coat', color: 'camel', created_at: nowIso(), updated_at: nowIso() },
      { brand: 'Uniqlo', material: 'Wool', season: 'Winter' },
    );
    const got = await agr.getAttributes(aid);
    ok('attributes: brand/material/season persist with the garment', got.brand === 'Uniqlo' && got.material === 'Wool' && got.season === 'Winter');
    ok('attributes: only known keys are returned', Object.keys(got).length === 3);
    await agr.setAttributes(aid, { material: 'Cashmere', season: '' }, nowIso());
    const after = await agr.getAttributes(aid);
    ok('attributes: setAttributes updates a key', after.material === 'Cashmere');
    ok('attributes: a blank value clears that key', after.season === undefined);
    ok('attributes: untouched keys are preserved', after.brand === 'Uniqlo');
    // Deleting the garment cascades its attributes away (FK ON DELETE CASCADE).
    await agr.remove(aid);
    ok('attributes: deleting a garment cascades its attributes', Object.keys(await agr.getAttributes(aid)).length === 0);
  }

  // --- Inventory-first entry: unnamed garments + season preservation ------------------------
  // A garment needs only photo + colour + category. Names are optional ('' in the NOT NULL column),
  // displayed via garmentLabel's colour + category fallback, and season is no longer edited.
  {
    const udb = new NodeSqliteDB();
    await migrate(udb);
    await seedTaxonomy(udb);
    const ugr = new GarmentRepository(udb);
    const uid = newId();
    await ugr.createWithAttributes(
      { id: uid, class_id: 201, color: 'Navy', image_path: '/fake/jeans.jpg', created_at: nowIso(), updated_at: nowIso() },
      { brand: '', material: '' },
    );
    const unnamed = await ugr.getById(uid);
    ok('unnamed: garment saves without a name', unnamed != null && unnamed.name === '');
    ok('unnamed: stable id preserved', unnamed?.id === uid);
    ok('unnamed: label falls back to colour + category', unnamed != null && garmentLabel(unnamed) === 'Navy Jeans');
    ok('unnamed: label uses name when given', garmentLabel({ name: '  Fave jeans ', color: 'Navy', class_id: 201 }) === 'Fave jeans');
    ok('unnamed: label with nothing set is not empty', garmentLabel({ name: '', color: null, class_id: null }) === 'Untitled garment');
    ok('unnamed: blank name is stored as empty', await (async () => {
      const wid = newId();
      await ugr.create({ id: wid, class_id: 101, name: '   ', color: 'Red', created_at: nowIso(), updated_at: nowIso() });
      return (await ugr.getById(wid))?.name === '';
    })());

    // Editing: naming then un-naming round-trips; colour is still searchable on unnamed rows.
    await ugr.update(uid, { name: 'Weekend jeans' }, nowIso());
    ok('unnamed: edit adds a name', (await ugr.getById(uid))?.name === 'Weekend jeans');
    await ugr.update(uid, { name: '' }, nowIso());
    ok('unnamed: edit clears the name', (await ugr.getById(uid))?.name === '');
    ok('unnamed: search by colour finds unnamed garments', (await ugr.query({ search: 'navy' })).some((g) => g.id === uid));
    ok('unnamed: search by category finds unnamed garments', (await ugr.query({ search: 'jeans' })).some((g) => g.id === uid));
    await ugr.create({ id: newId(), class_id: 101, name: 'Alpha Tee', color: 'White', created_at: nowIso(), updated_at: nowIso() });
    const sorted = await ugr.query({ sort: 'name' });
    ok('unnamed: name sort puts unnamed garments last', sorted[0]?.name === 'Alpha Tee' && sorted[sorted.length - 1]?.name === '');

    // Season: no longer collected, but an existing value survives an edit that omits it.
    await ugr.setAttributes(uid, { season: 'Winter' }, nowIso());
    await ugr.setAttributes(uid, { brand: 'Levi', material: 'Denim' }, nowIso());
    const kept = await ugr.getAttributes(uid);
    ok('season: existing season survives an edit without it', kept.season === 'Winter' && kept.brand === 'Levi');

    // Outfit builder: an unnamed garment can be part of an outfit.
    const uor = new OutfitRepository(udb);
    const oid = newId();
    await uor.create({ id: oid, name: 'Weekend', created_at: nowIso(), updated_at: nowIso() }, [uid, sorted[0]!.id]);
    ok('unnamed: outfit includes unnamed garment', (await uor.getWithGarments(oid))?.garments.some((g) => g.id === uid) === true);

    // Validation: photo + colour + category are the only required fields.
    ok('validateGarment: photo + colour + category is enough', validateGarment({ hasPhoto: true, color: 'Navy', classId: 201 }).ok);
    const missing = validateGarment({ hasPhoto: false, color: ' ', classId: null });
    ok('validateGarment: flags missing photo, colour and category', !missing.ok && missing.errors.length === 3);
  }

  // --- Legacy garment editing: only changed fields are validated and written --------------------
  // Older rows can lack colour/category and hold untrimmed text. The edit screen diffs the form
  // (garmentEditChanges) and saves only that diff, so unrelated edits never force repairs or rewrite
  // untouched values. These run the exact screen path: form -> diff -> validate -> updateWithAttributes.
  {
    const ldb = new NodeSqliteDB();
    await migrate(ldb);
    await seedTaxonomy(ldb);
    const lgr = new GarmentRepository(ldb);
    const lid = newId();
    const t0 = '2025-01-01T00:00:00.000Z';
    // Raw inserts mimic legacy data: no colour, no category, untrimmed name/notes/brand, a stored season.
    await ldb.runAsync(
      `INSERT INTO garments (id, class_id, name, color, notes, image_path, ingestion_id, bytes, available, created_at, updated_at)
       VALUES (?, NULL, ?, NULL, ?, ?, NULL, ?, 1, ?, ?)`,
      [lid, ' Old shirt ', '  worn at uni ', '/fake/old.jpg', 1234, t0, t0],
    );
    for (const [key, value] of [['brand', 'Acme '], ['material', 'Linen'], ['season', 'Summer']] as const) {
      await ldb.runAsync('INSERT INTO garment_attributes (id, garment_id, key, value) VALUES (?, ?, ?, ?)', [newId(), lid, key, value]);
    }
    const snapshot = async () => ({ row: (await lgr.getById(lid))!, attrs: await lgr.getAttributes(lid) });
    const edit = async (change: Partial<GarmentEditForm>) => {
      const { row, attrs } = await snapshot();
      const form = garmentEditForm(row, attrs);
      const changes = garmentEditChanges(form, { ...form, ...change });
      const check = validateGarmentEdit(changes, { ...form, ...change });
      if (check.ok) await lgr.updateWithAttributes(lid, changes.patch, changes.attrs, nowIso());
      return { check, changes };
    };
    /** Every column/attribute other than `except` (and updated_at) is byte-for-byte what it was. */
    const unchangedExcept = (before: Awaited<ReturnType<typeof snapshot>>, after: Awaited<ReturnType<typeof snapshot>>, except: string[]) =>
      (Object.keys(before.row) as (keyof Garment)[]).every((k) => k === 'updated_at' || except.includes(k) || before.row[k] === after.row[k]) &&
      JSON.stringify(before.attrs) === JSON.stringify(after.attrs);

    const s0 = await snapshot();
    const noop = await edit({});
    ok('legacy edit: saving an untouched form writes nothing', noop.check.ok && Object.keys(noop.changes.patch).length === 0 && (await lgr.getById(lid))?.updated_at === t0);

    const r1 = await edit({ available: false });
    const s1 = await snapshot();
    ok('legacy edit: toggling Available needs no colour/category repair', r1.check.ok && s1.row.available === 0);
    ok('legacy edit: toggle patch touches only availability', JSON.stringify(r1.changes.patch) === '{"available":0}' && Object.keys(r1.changes.attrs).length === 0);
    ok('legacy edit: toggle preserves every other field exactly (incl. whitespace, nulls, season)', unchangedExcept(s0, s1, ['available']));
    ok('legacy edit: updated_at is bumped on a real change', s1.row.updated_at !== t0);

    const r2 = await edit({ name: 'Weekend shirt' });
    const s2 = await snapshot();
    ok('legacy edit: rename without colour/category', r2.check.ok && s2.row.name === 'Weekend shirt' && s2.row.color === null && s2.row.class_id === null);
    ok('legacy edit: rename preserves every other field exactly', unchangedExcept(s1, s2, ['name']));

    const r3 = await edit({ color: 'Navy' });
    const s3 = await snapshot();
    ok('legacy edit: colour updates independently (category stays missing)', r3.check.ok && s3.row.color === 'Navy' && s3.row.class_id === null);
    ok('legacy edit: colour change preserves every other field exactly', unchangedExcept(s2, s3, ['color']));

    const r4 = await edit({ classId: 201 });
    const s4 = await snapshot();
    ok('legacy edit: category updates independently', r4.check.ok && s4.row.class_id === 201 && s4.row.color === 'Navy');
    ok('legacy edit: category change preserves every other field exactly', unchangedExcept(s3, s4, ['class_id']));

    const r5 = await edit({ color: '  ' });
    ok('legacy edit: clearing a set colour is rejected and not written', !r5.check.ok && (await lgr.getById(lid))?.color === 'Navy');
    const r6 = await edit({ classId: null });
    ok('legacy edit: clearing a set category is rejected and not written', !r6.check.ok && (await lgr.getById(lid))?.class_id === 201);

    const r7 = await edit({ material: 'Cotton' });
    const s7 = await snapshot();
    ok('legacy edit: attribute edit keeps untouched brand whitespace and season', r7.check.ok && s7.attrs.material === 'Cotton' && s7.attrs.brand === 'Acme ' && s7.attrs.season === 'Summer');
    ok('legacy edit: attribute edit leaves garment columns alone', (Object.keys(s4.row) as (keyof Garment)[]).every((k) => k === 'updated_at' || s4.row[k] === s7.row[k]));
  }

  // --- Purchase details + duplicate (Phase 2) --------------------------------------------------
  // Money is stored in integer cents, purchase metadata is optional, and duplicating a garment copies
  // it without ever duplicating the photo bytes or losing the original when one copy is deleted.
  {
    ok('money: "49.99" parses to 4999 cents', parsePriceToCents('49.99') === 4999);
    ok('money: "50" parses to 5000 cents', parsePriceToCents('50') === 5000);
    ok('money: comma decimals are accepted', parsePriceToCents('49,5') === 4950);
    ok('money: three decimal places is invalid', parsePriceToCents('49.999') === 'invalid');
    ok('money: letters are invalid', parsePriceToCents('cheap') === 'invalid');
    ok('money: an empty price clears it', parsePriceToCents('  ') === null);
    ok('money: cents render as "49.99"', centsToPriceText(4999) === '49.99' && centsToPriceText(null) === '');
    ok('money: price formats with currency', formatMoney(4999, 'USD') === '49.99 USD' && formatMoney(null, 'USD') === null);
    ok('money: real dates pass, impossible ones fail', isIsoDate('2025-02-28') && isIsoDate('2024-02-29') && !isIsoDate('2025-02-30') && !isIsoDate('28/02/2025'));
    ok('money: currency normalises to a 3-letter code', normalizeCurrency(' usd ') === 'USD' && normalizeCurrency('dollars') === null && isValidCurrencyText(''));

    const pdb = new NodeSqliteDB();
    await migrate(pdb);
    await seedTaxonomy(pdb);
    const pgr = new GarmentRepository(pdb);
    const pid = newId();
    const pt = '2025-03-01T10:00:00.000Z';
    await pgr.createWithAttributes(
      {
        id: pid, class_id: 101, name: 'Navy Tee', color: 'Navy', image_path: '/own/navy.jpg', bytes: 2048,
        purchase_date: '2024-11-05', purchase_price_cents: 4999, purchase_currency: 'USD',
        created_at: pt, updated_at: pt,
      },
      { brand: 'Acme', material: 'Cotton', season: 'Summer' },
    );
    const stored = (await pgr.getById(pid))!;
    ok('purchase: date, cents and currency round-trip', stored.purchase_date === '2024-11-05' && stored.purchase_price_cents === 4999 && stored.purchase_currency === 'USD');
    ok('purchase: owned bytes still count once', (await pgr.totalOwnedImageBytes()) === 2048);

    const dupId = await pgr.duplicate(pid, newId(), '2025-03-02T10:00:00.000Z');
    const dup = (await pgr.getById(dupId!))!;
    ok('duplicate: creates a second row', dupId != null && (await pgr.count()) === 2 && dupId !== pid);
    ok(
      'duplicate: copies category, colour, photo, attributes and purchase details',
      dup.class_id === 101 && dup.color === 'Navy' && dup.image_path === '/own/navy.jpg' &&
        dup.purchase_price_cents === 4999 && dup.purchase_currency === 'USD' &&
        (await pgr.getAttributes(dup.id)).brand === 'Acme',
    );
    ok('duplicate: the copy is available and not favourited', dup.available === 1 && dup.favorite === 0 && dup.in_laundry === 0);
    ok('duplicate: a shared photo is never counted twice in storage', (await pgr.totalOwnedImageBytes()) === 2048);
    const delDup = await pgr.removeWithImage(dup.id);
    ok('duplicate: deleting one copy keeps the photo the other still uses', delDup.orphanImagePath === null && (await pgr.getById(pid))?.image_path === '/own/navy.jpg');
    ok('duplicate: a missing source returns null', (await pgr.duplicate('nope', newId(), pt)) === null);

    // Editing purchase fields: only the changed field is written and invalid input is rejected.
    const form0 = garmentEditForm((await pgr.getById(pid))!, await pgr.getAttributes(pid));
    const priceChange = garmentEditChanges(form0, { ...form0, purchasePrice: '59.50' });
    ok('edit: a new price becomes integer cents', priceChange.patch.purchase_price_cents === 5950);
    ok('edit: an invalid price is rejected by validation', !validateGarmentEdit(garmentEditChanges(form0, { ...form0, purchasePrice: 'abc' }), { ...form0, purchasePrice: 'abc' }).ok);
    ok('edit: an invalid date is rejected by validation', !validateGarmentEdit(garmentEditChanges(form0, { ...form0, purchaseDate: '2024-13-01' }), { ...form0, purchaseDate: '2024-13-01' }).ok);
    ok('edit: clearing purchase date is allowed', garmentEditChanges(form0, { ...form0, purchaseDate: '' }).patch.purchase_date === null);
    ok('edit: an untouched purchase block writes nothing', Object.keys(garmentEditChanges(form0, { ...form0 }).patch).length === 0);

    // Migration 9 is additive: a v8 database keeps its garments and gains the nullable columns.
    const v8 = new NodeSqliteDB();
    await v8.execAsync(MIGRATIONS.slice(0, 8).map((m) => m.up).join('\n'));
    await v8.execAsync('PRAGMA user_version = 8');
    await v8.runAsync(
      `INSERT INTO garments (id, name, created_at, updated_at) VALUES ('legacy', 'Old coat', ?, ?)`,
      [pt, pt],
    );
    await migrate(v8);
    const upgraded = await v8.getFirstAsync<{ name: string; purchase_price_cents: number | null }>('SELECT name, purchase_price_cents FROM garments WHERE id = ?', ['legacy']);
    ok('migration 9: a v8 wardrobe upgrades and keeps its garments', upgraded?.name === 'Old coat' && upgraded?.purchase_price_cents === null);
  }


  // The single browse query must COMBINE filters (older code made search and category exclusive) and
  // honour the sort order, all in SQL so it scales. class_id 101 = t_shirt (macro 1 / upperwear),
  // 201 = jeans (macro 2 / lowerwear), 301 = a jacket class (macro 3 / outerwear per the taxonomy).
  {
    const qdb = new NodeSqliteDB();
    await migrate(qdb);
    await seedTaxonomy(qdb);
    const qgr = new GarmentRepository(qdb);
    const mk = async (name: string, classId: number, color: string, available = 1) =>
      qgr.create({ id: newId(), class_id: classId, name, color, available, created_at: nowIso(), updated_at: nowIso() });
    await mk('Blue Tee', 101, 'blue');
    await mk('Red Tee', 101, 'red');
    await mk('Blue Jeans', 201, 'blue');
    await mk('Olive Jacket', 301, 'olive', 0);

    ok('query: no filters returns everything', (await qgr.query()).length === 4);
    ok('query: text search matches name/colour/type', (await qgr.query({ search: 'blue' })).length === 2);
    ok('query: category filter alone', (await qgr.query({ macroId: 1 })).length === 2);
    // The real fix: search AND category together (blue + upperwear = just the Blue Tee).
    ok('query: search + category COMBINE', (await qgr.query({ search: 'blue', macroId: 1 })).length === 1);
    ok('query: availableOnly excludes unavailable garments', (await qgr.query({ availableOnly: true })).length === 3);
    const byName = await qgr.query({ sort: 'name' });
    ok('query: sort by name is alphabetical', byName[0]?.name === 'Blue Jeans' && byName[3]?.name === 'Red Tee');
    const byCat = await qgr.query({ sort: 'category' });
    ok('query: sort by category groups by parent category', byCat.length === 4);
    ok('query: limit/offset paginate', (await qgr.query({ limit: 2, offset: 0 })).length === 2 && (await qgr.query({ limit: 2, offset: 2 })).length === 2);
  }

  // --- Imported-photo deletion rules (Phase 2) ------------------------------------------------
  // Deleting an imported photo removes its record + metadata and reports the orphan file to clean up,
  // but is REFUSED while a garment still references it (integrity + FK safety).
  {
    const ddb = new NodeSqliteDB();
    await migrate(ddb);
    await seedTaxonomy(ddb);
    const dIng = new IngestionRepository(ddb);
    const dGr = new GarmentRepository(ddb);
    const impId = newId();
    await dIng.insert({ id: impId, content_hash: 'DEL1', ...common, original_path: '/o/del1.jpg', bytes: 500 });
    await ddb.runAsync(
      "INSERT INTO image_metadata (id, owner_type, owner_id, path, kind, created_at) VALUES (?, 'ingestion', ?, '/o/del1.jpg', 'original', ?)",
      [newId(), impId, nowIso()],
    );
    ok('delete-import: a free imported photo reports its orphan file', (await dIng.deleteImport(impId)).orphanImagePath === '/o/del1.jpg');
    ok('delete-import: the ingestion record is gone', (await dIng.getById(impId)) === null);
    const metaLeft = await ddb.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM image_metadata WHERE owner_id = ?", [impId]);
    ok('delete-import: its image_metadata is gone too', (metaLeft?.n ?? 0) === 0);

    // Now one that a garment references: deletion must be blocked, nothing removed.
    const impId2 = newId();
    await dIng.insert({ id: impId2, content_hash: 'DEL2', ...common, original_path: '/o/del2.jpg', bytes: 500 });
    await dGr.create({ id: newId(), name: 'From import', image_path: '/o/del2.jpg', ingestion_id: impId2, created_at: nowIso(), updated_at: nowIso() });
    ok('delete-import: linked-garment count is reported', (await dIng.linkedGarmentCount(impId2)) === 1);
    const blocked = await dIng.deleteImport(impId2);
    ok('delete-import: blocked while a garment references the photo', blocked.blockedByGarment === true && blocked.orphanImagePath === null);
    ok('delete-import: blocked deletion leaves the record intact', (await dIng.getById(impId2)) !== null);
  }

  // --- Unfinished-work count: imported photos not yet in the closet (Phase 5 Home shortcut) ----
  {
    const udb = new NodeSqliteDB();
    await migrate(udb);
    await seedTaxonomy(udb);
    const uIng = new IngestionRepository(udb);
    const uGr = new GarmentRepository(udb);
    const i1 = newId();
    const i2 = newId();
    await uIng.insert({ id: i1, content_hash: 'U1', ...common });
    await uIng.insert({ id: i2, content_hash: 'U2', ...common });
    ok('unfinished: both fresh imports are unconverted', (await uIng.countWithoutGarment()) === 2);
    await uGr.create({ id: newId(), name: 'From i1', ingestion_id: i1, created_at: nowIso(), updated_at: nowIso() });
    ok('unfinished: converting one leaves one outstanding', (await uIng.countWithoutGarment()) === 1);
  }

  // --- Import lifecycle without detection ------------------------------------------------------
  // A photo is imported once, stays a duplicate while its record exists, and can be imported again
  // after the user deletes the record. This replaces the old "re-run detection" retry action.
  {
    const rdb = new NodeSqliteDB();
    await migrate(rdb);
    const rIng = new IngestionRepository(rdb);
    const fake = makeFakeStore();
    const svc = new IngestionService(rdb, svcDeps(fake.store));
    const first = await svc.importBatch([item('file://reimport')]);
    ok('import lifecycle: first import succeeds', first.imported === 1 && first.failed === 0);
    const again = await svc.importBatch([item('file://reimport')]);
    ok('import lifecycle: a second import is a duplicate', again.duplicates === 1 && again.imported === 0);
    const rec = (await rIng.list())[0]!;
    const del = await rIng.deleteImport(rec.id);
    ok('import lifecycle: an unconverted import can be deleted', del.blockedByGarment === false && del.orphanImagePath === rec.original_path);
    const third = await svc.importBatch([item('file://reimport')]);
    ok('import lifecycle: the same photo can be imported again after deletion', third.imported === 1);
  }

  // --- App-restart persistence (Phase 1) ------------------------------------------------------
  // A real file-backed database is written, closed (simulating the app quitting), then reopened.
  // Data must survive, and re-running migrations on the existing file must be a no-op at the latest
  // version — proving user_version tracking persists and the schema is never re-applied destructively.
  {
    const dir = mkdtempSync(join(tmpdir(), 'wardrobe-restart-'));
    const file = join(dir, 'wardrobe.db');
    try {
      const db1 = new NodeSqliteDB(file);
      ok('restart: first open migrates to the latest version', (await migrate(db1)) === latest);
      await seedTaxonomy(db1);
      const ing1 = new IngestionRepository(db1);
      const gr1 = new GarmentRepository(db1);
      await ing1.insert({ id: newId(), content_hash: 'RESTART1', ...common });
      const persistId = newId();
      await gr1.create({ id: persistId, class_id: 101, name: 'Persisted Tee', created_at: nowIso(), updated_at: nowIso() });
      const iBefore = await ing1.count();
      const gBefore = await gr1.count();
      db1.close();
      ok('restart: DB file exists on disk after close', existsSync(file));

      const db2 = new NodeSqliteDB(file);
      ok('restart: reopening an existing DB re-runs no migrations (already latest)', (await migrate(db2)) === latest);
      const ing2 = new IngestionRepository(db2);
      const gr2 = new GarmentRepository(db2);
      ok('restart: imported records survive a restart', (await ing2.count()) === iBefore && iBefore === 1);
      ok('restart: garments survive a restart', (await gr2.count()) === gBefore && gBefore === 1);
      ok('restart: a specific garment is intact after restart', (await gr2.getById(persistId))?.name === 'Persisted Tee');
      ok('restart: re-seeding taxonomy stays idempotent (no duplicates)', await (async () => {
        await seedTaxonomy(db2);
        const n = await db2.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM garment_classes');
        return n?.n === ALL_CLASSES.length;
      })());
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // --- Interrupted upgrade, imported-photo links, search --------------------------------------
  {
    const db = new NodeSqliteDB(':memory:');
    await migrate(db);
    await db.execAsync('PRAGMA user_version = 2'); // column added, version never written
    ok('migrate: a database left half-upgraded still opens', (await migrate(db)) === latest);
    await seedTaxonomy(db);
    const ing = new IngestionRepository(db);
    const gr = new GarmentRepository(db);
    const recId = newId();
    await ing.insert({
      id: recId, image_id: newId(), source: 'gallery', original_path: '/p.jpg', content_hash: 'LINKS1',
      detection_provider: 'placeholder', detection_status: 'MODEL_UNAVAILABLE', created_at: nowIso(),
    });
    ok('imports: a new photo has no garments', (await ing.list(-1))[0]?.garment_count === 0);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const id = newId();
      ids.push(id);
      await gr.create({ id, class_id: 101, ingestion_id: recId, image_path: '/p.jpg', created_at: nowIso(), updated_at: nowIso() });
    }
    ok('imports: one photo can hold several garments', (await ing.list(-1))[0]?.garment_count === 2);
    ok('imports: garments are listed by their photo', (await gr.listByIngestion(recId)).length === 2);
    ok('closet: searching the displayed class name matches', (await gr.query({ search: 't shirt' })).length === 2);
    ok('closet: limit -1 returns everything', (await gr.query({ limit: -1 })).length === 2);
    await gr.setAttributes(ids[0]!, { material: 'Linen', season: 'Summer' });
    ok(
      'closet: material and season filters narrow results and combine',
      (await gr.query({ material: 'linen' })).length === 1 &&
        (await gr.query({ season: 'SUMMER' })).length === 1 &&
        (await gr.query({ material: 'Linen', season: 'Summer' })).length === 1 &&
        (await gr.query({ material: 'Linen', season: 'Winter' })).length === 0,
    );
    const facets = await gr.filterOptions();
    ok('closet: filter options list materials and seasons', facets.materials.includes('Linen') && facets.seasons.includes('Summer'));
    db.close();
  }

  console.log(`\nCHECKS PASSED: ${passed}`);
  log.forEach((l) => console.log('  ' + l));
  console.log('\nALL MOBILE DATA-LAYER + LOGIC TESTS PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
