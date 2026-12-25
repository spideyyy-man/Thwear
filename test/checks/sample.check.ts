import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { seedTaxonomy } from '../../src/taxonomy/taxonomy';
import { createBackup, mergeBackup, type BackupFiles } from '../../src/features/backup/backup';
import { GarmentRepository } from '../../src/features/garments/repository';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { PlannerRepository } from '../../src/features/planner/repository';
import { SAMPLE_GARMENTS, addSample, hasSample, removeSample, type SampleKey } from '../../src/features/sample/sample';
import { isolate } from '../../src/features/studio/cutout';

const TODAY = '2026-06-15';
const NOW = '2026-06-01T10:00:00.000Z';
const LATER = '2099-01-01T00:00:00.000Z';
const photo = async (_: SampleKey, id: string) => ({ path: `/originals/${id}-1.png`, bytes: 1 });

async function device() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  return { db, garments: new GarmentRepository(db), outfits: new OutfitRepository(db), planner: new PlannerRepository(db) };
}

export default async function (check: Check) {
  await check('sample: can be added again after its clothes were given away', async () => {
    const d = await device();
    await addSample(d, photo, TODAY);
    for (const key of ['hoodie-grey', 'jeans-blue', 'jacket-black']) await d.garments.retire(`sample-${key}`, 'Donated', '2020-01-01T00:00:00.000Z');
    await d.db.runAsync('DELETE FROM wear_log');
    await d.db.runAsync('DELETE FROM outfit_plans');
    await addSample(d, photo, TODAY);
    assert.equal((await d.planner.history()).length, 2);
    assert.equal((await d.planner.plansBetween(TODAY, '2026-06-30')).length, 2);
  });

  await check('sample: taken out before a backup is added, it hides none of the real days, plans or clothes', async () => {
    const disk = new Map<string, Uint8Array>();
    const files: BackupFiles = {
      readFile: async (p) => disk.get(p) ?? null,
      writeFile: async (p, b) => void disk.set(p, b),
      makeDir: async () => {},
      deleteDir: async () => {},
      deleteFile: async (p) => void disk.delete(p),
    };
    const old = await device();
    await old.garments.create({ id: 'mine', class_id: 101, name: 'Mine', created_at: NOW, updated_at: NOW });
    await old.outfits.create({ id: 'own', name: 'Own', created_at: NOW, updated_at: NOW }, ['mine']);
    await addSample(old, photo, '2026-01-10');
    await old.garments.update('sample-tee-white', { name: 'My wedding shirt' }, LATER);
    const worn = ['2026-06-11', '2026-06-13', '2026-06-14'];
    const planned = ['2026-06-16', '2026-06-17'];
    for (const d of worn) await old.planner.markWorn(d, 'own', 'real', NOW);
    for (const d of planned) await old.planner.setPlan(d, 'own', NOW);
    const parts: Uint8Array[] = [];
    await createBackup(old.db, files, { write: async (b) => void parts.push(b.slice()) }, { appVersion: '1', exportedAt: NOW });
    const zip = Buffer.concat(parts);
    const reader = { size: zip.length, read: async (at: number, n: number) => new Uint8Array(zip.subarray(at, at + n)) };

    const fresh = await device();
    await addSample(fresh, photo, TODAY);
    await removeSample(fresh);
    await mergeBackup(fresh.db, files, reader, '/', '1-a');
    assert.deepEqual((await fresh.planner.wornBetween(worn[0]!, worn[2]!)).map((w) => [w.date, w.note]), worn.map((d) => [d, 'real']));
    assert.deepEqual((await fresh.planner.plansBetween(planned[0]!, planned[1]!)).map((p) => p.outfit_id), ['own', 'own']);
    assert.equal((await fresh.garments.getById('sample-tee-white'))!.name, 'My wedding shirt');

    // The order matters, so Profile must keep it: clear first, add second.
    const screen = readFileSync(path.join(__dirname, '../../app/(tabs)/profile.tsx'), 'utf8');
    assert.match(screen, /if \(await hasSample\(db\)\) await clearSample\(repos\);\s+return addFromBackup\(/);
  });

  await check('sample: what is left after its clothes or its outfits were deleted by hand is still found and taken out', async () => {
    for (const outfitsToo of [false, true]) {
      const w = await device();
      await addSample(w, photo, TODAY);
      await w.garments.removeMany(SAMPLE_GARMENTS.map(([key]) => `sample-${key}`));
      if (outfitsToo) for (const id of ['weekend', 'office', 'evening', 'cold']) await w.outfits.removeWithImage(`sample-${id}`);
      // A day of the user's own with nothing left on it, and one that only shares the note.
      await w.db.runAsync("INSERT INTO wear_log (id, date, outfit_name, note, created_at) VALUES ('a', '2026-05-01', 'Weekend', NULL, ?), ('b', '2026-05-02', 'Mine', 'Sample', ?)", [LATER, LATER]);
      assert.equal(await hasSample(w.db), true);
      await removeSample(w);
      assert.equal(await hasSample(w.db), false);
      assert.deepEqual((await w.planner.history(-1)).map((x) => x.id).sort(), ['a', 'b']);
      assert.equal((await w.planner.upcoming('2026-01-01', 50)).length, 0);
    }
  });

  await check('sample: after a restore renamed its photos, a starred piece goes only if it still has its own picture', async () => {
    const w = await device();
    await addSample(w, photo, TODAY);
    for (const [id, path] of [['sample-skirt-black', '/r/assets-1.png'], ['sample-dress-maroon', '/r/assets-2.png']] as const) {
      await w.garments.setFavorite(id, true, LATER);
      await w.db.runAsync('UPDATE garments SET image_path = ? WHERE id = ?', [path, id]);
    }
    const removed = await removeSample(w, async (key, path) => key === 'skirt-black' && path === '/r/assets-1.png');
    assert.ok(removed.includes('/r/assets-1.png') && !removed.includes('/r/assets-2.png'));
    assert.equal(await w.garments.getById('sample-skirt-black'), null);
    assert.ok(await w.garments.getById('sample-dress-maroon'));
  });

  await check('sample: a plan or a day the user made with a sample outfit stays', async () => {
    const w = await device();
    await addSample(w, photo, TODAY);
    await w.planner.setPlan('2026-06-25', 'sample-weekend', LATER);
    // Recorded again on a day of the sample, which carries the note over.
    await w.planner.markWorn('2026-06-13', 'sample-cold', 'Sample', LATER, { replace: true });
    await removeSample(w);
    assert.deepEqual((await w.planner.upcoming('2026-01-01', 50)).map((p) => [p.date, p.outfit_id]), [['2026-06-25', 'sample-weekend']]);
    assert.equal((await w.outfits.getWithGarments('sample-weekend'))!.garments.length, 3);
    assert.deepEqual((await w.planner.history(-1)).map((x) => x.date), ['2026-06-13']);
    assert.equal((await w.planner.wornGarmentIds('2026-06-13')).length, 3);
  });

  await check('sample: added again on a later day, it still comes out whole', async () => {
    const w = await device();
    await addSample(w, photo, TODAY);
    await new Promise((done) => setTimeout(done, 5)); // a different creation time
    await addSample(w, photo, '2026-07-20');
    assert.equal((await w.planner.history(-1)).length, 6);
    await removeSample(w);
    assert.equal(await hasSample(w.db), false);
    assert.equal(await w.outfits.count(true), 0);
    assert.equal((await w.planner.history(-1)).length, 0);
    assert.equal((await w.planner.upcoming('2026-01-01', 50)).length, 0);
  });

  await check('sample pictures: 3:4, and the 3D view can cut every garment from its background', () => {
    for (const [key] of SAMPLE_GARMENTS) {
      const { width, height, px } = decode(readFileSync(path.join(__dirname, `../../assets/sample/${key}.png`)));
      assert.ok(Math.abs(width / height - 3 / 4) < 0.01, key);
      const before = px.slice();
      const { box } = isolate(px, width, height);
      assert.ok(box.width < width * 0.95 && box.height < height * 0.95, `${key}: background was not found`);
      assert.ok(box.width > width * 0.3 && box.height > height * 0.3, `${key}: garment was lost`);
      // The middle of the garment was not painted over: the flood did not leak into light cloth.
      const mid = ((Math.floor(height * (key === 'sneakers-white' ? 0.66 : 0.4)) * width) + Math.floor(width * 0.4)) * 4;
      assert.deepEqual([...px.slice(mid, mid + 3)], [...before.slice(mid, mid + 3)], `${key}: middle`);
      let painted = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] !== before[i] || px[i + 1] !== before[i + 1] || px[i + 2] !== before[i + 2]) painted++;
      assert.ok(painted < (width * height * 9) / 10, `${key}: cloth was painted over`);
    }
  });
}

/** Just enough PNG for scripts/make-sample-art.js: 8-bit RGB, one IDAT, no interlace. */
function decode(png: Buffer): { width: number; height: number; px: Uint8ClampedArray } {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const at = png.indexOf('IDAT');
  const raw = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
  const stride = width * 3;
  const rows = Buffer.alloc(stride * height);
  const px = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const type = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? rows[y * stride + i - 3]! : 0;
      const b = y ? rows[(y - 1) * stride + i]! : 0;
      const c = i >= 3 && y ? rows[(y - 1) * stride + i - 3]! : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const guess = type === 1 ? a : type === 2 ? b : type === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0;
      const v = (raw[y * (stride + 1) + 1 + i]! + guess) & 255;
      rows[y * stride + i] = v;
      px[(y * width + Math.floor(i / 3)) * 4 + (i % 3)] = v;
    }
  }
  return { width, height, px };
}
