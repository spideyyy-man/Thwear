import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { seedTaxonomy } from '../../src/taxonomy/taxonomy';
import { GarmentRepository } from '../../src/features/garments/repository';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { PlannerRepository } from '../../src/features/planner/repository';
import { PackingRepository } from '../../src/features/packing/repository';
import { SAMPLE_GARMENTS, addSample, hasSample, removeSample, type SampleKey } from '../../src/features/sample/sample';
import { errorReport } from '../../src/features/about/report';
import { LICENCES, PRIVACY } from '../../src/features/about/content';

const { refuseDebugBundle } = require('../../plugins/withReleaseSigning');
const { assertBuiltFromSource, plainCameraManifest } = require('../../plugins/withPlainCamera');

const TODAY = '2026-05-10';
const ADDED = '2026-05-10T08:00:00.000Z';
const LATER = '2099-01-01T00:00:00.000Z';
const photo = async (_: SampleKey, id: string) => ({ path: `/originals/${id}-1.png`, bytes: 1 });

async function wardrobe() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  const repos = { db, garments: new GarmentRepository(db), outfits: new OutfitRepository(db), planner: new PlannerRepository(db) };
  const mine = (id: string) => repos.garments.create({ id, class_id: 101, name: id, color: 'Navy', created_at: ADDED, updated_at: ADDED });
  const left = async () => (await db.getAllAsync<{ id: string }>("SELECT id FROM garments WHERE id LIKE 'sample-%' ORDER BY id")).map((r) => r.id);
  return { ...repos, repos, mine, left };
}

export default async function (check: Check) {
  await check('sample: removing it takes everything when nothing was touched, washing and starring included', async () => {
    const w = await wardrobe();
    await addSample(w.repos, photo, TODAY);
    await w.garments.setLaundryMany(['sample-tee-white'], LATER);
    await w.garments.setFavorite('sample-tee-navy', true, LATER);
    assert.equal((await removeSample(w.repos)).length, SAMPLE_GARMENTS.length);
    assert.equal(await hasSample(w.db), false);
    assert.equal(await w.outfits.count(true), 0);
    assert.equal((await w.planner.history(-1)).length, 0);
  });

  await check('sample: outfits, days, packing lists and edits of the user survive removing it', async () => {
    const w = await wardrobe();
    await addSample(w.repos, photo, TODAY);
    await w.mine('mine');
    await w.mine('mine2');
    // Plan keeps the old note "Sample" when a day is recorded again.
    await w.planner.markWornGarments('2026-05-09', ['mine', 'mine2'], 'Sample', ADDED, { replace: true });
    await w.planner.markWornGarments('2026-05-01', ['sample-tee-white'], null, ADDED);
    await w.outfits.create({ id: 'own', name: 'Mine', created_at: ADDED, updated_at: ADDED }, ['mine', 'sample-jeans-blue']);
    await w.outfits.updateMeta('sample-evening', 'Wedding', null, null, LATER);
    await w.db.runAsync("INSERT INTO packing_lists (id, name, created_at) VALUES ('trip', 'Goa', ?)", [ADDED]);
    await w.db.runAsync("INSERT INTO packing_list_items (list_id, garment_id, created_at) VALUES ('trip', 'sample-shorts-olive', ?)", [ADDED]);
    await w.garments.replaceImage('sample-skirt-black', '/originals/abc.jpg', 1, LATER);
    await w.garments.setAttributes('sample-hoodie-grey', { brand: 'Uniqlo' }, LATER);

    const orphans = await removeSample(w.repos);
    assert.deepEqual(await w.left(), [
      'sample-coat-beige', 'sample-dress-maroon', 'sample-hoodie-grey', 'sample-jeans-blue', 'sample-shorts-olive', 'sample-skirt-black', 'sample-tee-white',
    ]);
    assert.ok(!orphans.includes('/originals/abc.jpg'));
    assert.equal((await w.outfits.getWithGarments('own'))!.garments.length, 2);
    assert.equal((await w.outfits.getWithGarments('sample-evening'))!.garments.length, 2);
    assert.deepEqual((await w.planner.wornGarmentIds('2026-05-09')).sort(), ['mine', 'mine2']);
    assert.deepEqual(await w.planner.wornGarmentIds('2026-05-01'), ['sample-tee-white']);
    assert.equal((await new PackingRepository(w.db).list())[0]!.item_count, 1);
    // The two untouched sample days and the outfits behind them are gone.
    assert.equal((await w.planner.history(-1)).length, 2);
    assert.equal(await w.outfits.count(true), 2);
  });

  await check('sample: adding again completes an interrupted add and refills emptied outfits', async () => {
    const w = await wardrobe();
    let n = 0;
    const killed = async (key: SampleKey, id: string) => {
      if (++n === 6) throw new Error('killed');
      return photo(key, id);
    };
    await assert.rejects(addSample(w.repos, killed, TODAY));
    await addSample(w.repos, photo, TODAY);
    assert.equal(await w.garments.count(), SAMPLE_GARMENTS.length);
    assert.equal(await w.outfits.count(), 4);

    await w.outfits.removeGarment('sample-office', 'sample-sneakers-white', LATER);
    await w.garments.removeMany(await w.left());
    await addSample(w.repos, photo, TODAY);
    assert.equal(await w.garments.count(), SAMPLE_GARMENTS.length);
    assert.equal((await w.outfits.getWithGarments('sample-weekend'))!.garments.length, 3);
    // An outfit the user edited is theirs: it is not put back to how it was.
    assert.equal((await w.outfits.getWithGarments('sample-office'))!.garments.length, 0);
  });

  await check('release signing: a store bundle is refused without a key, once per file', () => {
    const out: string = refuseDebugBundle('android {}');
    assert.match(out, /!project\.findProperty\('THWEAR_STORE_FILE'\) && .*it\.name == 'bundleRelease'/);
    assert.equal(refuseDebugBundle(out), out);
  });

  await check('camera: scanners stay out of the build and a camera is optional', () => {
    assert.throws(() => assertBuiltFromSource({}), /buildFromSource/);
    assertBuiltFromSource({ expo: { autolinking: { android: { buildFromSource: ['expo-camera'] } } } });
    const input = { manifest: { $: {}, application: [{ $: { 'android:name': '.MainApplication' } }] } };
    const { manifest } = plainCameraManifest(plainCameraManifest(input));
    assert.deepEqual(manifest['uses-feature'].map((f: { $: Record<string, string> }) => f.$['android:required']), ['false', 'false']);
    assert.deepEqual(manifest.application[0]['meta-data'], [{ $: { 'android:name': 'com.google.mlkit.vision.DEPENDENCIES', 'tools:node': 'remove' } }]);
  });

  await check('error details say where, never what the user typed', () => {
    const e = new Error('A record exists for “Date with Sam”.');
    e.stack = `Error: ${e.message}\n    at save (address at index.android.bundle:1:234)\n    at Date with Sam`;
    const text = errorReport(e, '1.3.0', 'android 36');
    assert.ok(!text.includes('Sam'));
    assert.match(text, /thwear 1\.3\.0, android 36\nError\n\s+at save .*:1:234\)/);
  });

  await check('about: the policy in the app is the published one, and every dependency has its licence', () => {
    const root = path.join(__dirname, '../..');
    const policy = readFileSync(path.join(root, 'docs/PRIVACY.md'), 'utf8').replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
    assert.equal(PRIVACY.length, policy.split(/^## /m).length - 1);
    for (const p of PRIVACY) assert.ok(policy.includes(`## ${p.title}\n${p.body}`), `${p.title}: run node scripts/make-about.js`);
    const listed = new Set(LICENCES.flatMap((l) => l.names));
    for (const name of Object.keys(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies)) {
      assert.ok(listed.has(name), `${name}: run node scripts/make-about.js`);
    }
    // Packages pulled in by those, and the Android libraries behind them.
    for (const name of ['expo-modules-core', 'react-native-reanimated', 'scheduler']) assert.ok(listed.has(name), name);
    for (const name of ['AndroidX', 'AndroidX CameraX', 'OkHttp', 'Glide', 'Android Image Cropper']) {
      assert.match(LICENCES.find((l) => l.names.includes(`${name} (Android)`))!.text, /^Apache License[^]*END OF TERMS AND CONDITIONS$/, name);
    }
    const keys = LICENCES.map((l) => l.names[0]);
    assert.equal(new Set(keys).size, keys.length, 'the About screen uses the first name as its key');
  });
}
