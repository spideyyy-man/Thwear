/* Data-layer + logic tests. Run: NODE_OPTIONS=--experimental-sqlite npx --yes tsx test/run.ts */
import { NodeSqliteDB } from './nodeSqliteAdapter';
import { migrate, MIGRATIONS } from '../src/db/migrations';
import { seedTaxonomy, MACRO_CATEGORIES, ALL_CLASSES } from '../src/taxonomy/taxonomy';
import { IngestionRepository } from '../src/features/ingestion/repository';
import { GarmentRepository } from '../src/features/garments/repository';
import { OutfitRepository } from '../src/features/outfits/repository';
import { PreferencesRepository } from '../src/features/preferences/repository';
import { PlaceholderDetectionProvider, uiLabelForStatus } from '../src/detection';
import { validateOutfit } from '../src/features/outfits/validation';
import { newId, nowIso } from '../src/services/ids';
import { pushCapturedPhotos, drainCapturedPhotos, clearCapturedPhotos, pendingCaptureCount } from '../src/features/ingestion/cameraBuffer';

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

  const prov = new PlaceholderDetectionProvider();
  const res = await prov.detect({ imagePath: 'x' });
  ok('placeholder returns MODEL_UNAVAILABLE + 0 detections', res.status === 'MODEL_UNAVAILABLE' && res.detections.length === 0);
  ok('placeholder fabricates nothing (modelVersion null)', res.modelVersion === null);
  ok('UI maps MODEL_UNAVAILABLE -> "NOT FOUND"', uiLabelForStatus('MODEL_UNAVAILABLE') === 'NOT FOUND');

  const ing = new IngestionRepository(db);
  const common = {
    image_id: newId(),
    source: 'gallery' as const,
    original_path: '/x.jpg',
    detection_provider: prov.id,
    detection_status: res.status,
    created_at: nowIso(),
  };
  ok('first ingestion insert succeeds', (await ing.insert({ id: newId(), content_hash: 'HASH1', ...common })) === true);
  ok('duplicate content_hash rejected (no double import)', (await ing.insert({ id: newId(), content_hash: 'HASH1', ...common })) === false);
  ok('existsByHash true', await ing.existsByHash('HASH1'));
  ok('distinct hash imports', (await ing.insert({ id: newId(), content_hash: 'HASH2', ...common })) === true);
  ok('ingestion count = 2', (await ing.count()) === 2);
  const st = await ing.countByStatus();
  ok('all ingested are MODEL_UNAVAILABLE', st['MODEL_UNAVAILABLE'] === 2);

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
  await outf.create({ id: oid, name: 'Casual', created_at: nowIso(), updated_at: nowIso() }, [gid, gid2]);
  ok('outfit created with 2 garments', (await outf.getWithGarments(oid))?.garments.length === 2);
  await gr.remove(gid2);
  ok('ON DELETE CASCADE removes outfit link when garment deleted', (await outf.getWithGarments(oid))?.garments.length === 1);

  // Outfit editing: add a garment to an existing outfit, edit its name/notes, then remove the garment.
  const gid3 = newId();
  await gr.create({ id: gid3, class_id: 301, name: 'Jacket', created_at: nowIso(), updated_at: nowIso() });
  await outf.addGarment(oid, gid3, nowIso());
  ok('addGarment attaches a garment to an existing outfit', (await outf.getWithGarments(oid))?.garments.length === 2);
  await outf.addGarment(oid, gid3, nowIso());
  ok('addGarment is idempotent (no duplicate link)', (await outf.getWithGarments(oid))?.garments.length === 2);
  await outf.updateMeta(oid, 'Smart casual', 'For the office', nowIso());
  const edited = await outf.getWithGarments(oid);
  ok('updateMeta updates name + notes', edited?.name === 'Smart casual' && edited?.notes === 'For the office');
  await outf.updateMeta(oid, 'Smart casual', null, nowIso());
  ok('updateMeta clears notes to null', (await outf.getWithGarments(oid))?.notes === null);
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
  ok('migration v2 is the latest and adds garments.bytes', (await migrate(sdb)) === latest && latest >= 2);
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

  console.log(`\nCHECKS PASSED: ${passed}`);
  log.forEach((l) => console.log('  ' + l));
  console.log('\nALL MOBILE DATA-LAYER + LOGIC TESTS PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
