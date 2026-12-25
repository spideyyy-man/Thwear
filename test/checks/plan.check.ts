import assert from 'node:assert/strict';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { seedTaxonomy } from '../../src/taxonomy/taxonomy';
import { GarmentRepository } from '../../src/features/garments/repository';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { PlannerRepository } from '../../src/features/planner/repository';
import { recordWear } from '../../src/features/planner/record';
import { PreferencesRepository } from '../../src/features/preferences/repository';
import { addMonths, formatDay, monthOf } from '../../src/features/planner/dates';

const NOW = '2026-01-01T00:00:00.000Z';

async function wardrobe() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  const garments = new GarmentRepository(db);
  for (const id of ['shirt', 'jacket', 'jeans']) {
    await garments.create({ id, class_id: 101, name: id, image_path: id === 'shirt' ? null : `/${id}.jpg`, created_at: NOW, updated_at: NOW });
  }
  const outfits = new OutfitRepository(db);
  await outfits.create({ id: 'o', name: 'Office', created_at: NOW, updated_at: NOW }, ['shirt', 'jacket']);
  return { db, garments, prefs: new PreferencesRepository(db), planner: new PlannerRepository(db) };
}

export default async function (check: Check) {
  await check('plan: a garment counts as worn up to and on the day it was retired, not after', async () => {
    const { db, planner } = await wardrobe();
    // Noon local time, so the test holds in any time zone.
    await db.runAsync('UPDATE garments SET retired_at = ? WHERE id = ?', [new Date(2026, 2, 10, 12).toISOString(), 'jacket']);
    await planner.markWorn('2026-03-09', 'o', null, NOW);
    await planner.markWorn('2026-03-10', 'o', null, NOW);
    await planner.markWorn('2026-03-20', 'o', null, NOW);
    assert.deepEqual((await planner.wornGarmentIds('2026-03-09')).sort(), ['jacket', 'shirt']);
    assert.deepEqual((await planner.wornGarmentIds('2026-03-10')).sort(), ['jacket', 'shirt']);
    await planner.markWorn('2026-03-11', 'o', null, NOW);
    assert.deepEqual(await planner.wornGarmentIds('2026-03-11'), ['shirt']);
    assert.deepEqual(await planner.wornGarmentIds('2026-03-20'), ['shirt']);
  });

  await check('plan: an outfit whose clothes are all gone is refused, and the day keeps its record', async () => {
    const { db, planner } = await wardrobe();
    await db.runAsync("UPDATE garments SET retired_at = ? WHERE id IN ('shirt', 'jacket')", [new Date(2026, 2, 10, 12).toISOString()]);
    await assert.rejects(planner.markWorn('2026-03-20', 'o', null, NOW), /in your wardrobe any more/);
    assert.deepEqual(await planner.history(-1), []);
    await planner.markWornGarments('2026-03-20', ['jeans'], 'mine', NOW);
    await assert.rejects(planner.markWorn('2026-03-20', 'o', null, NOW, { replace: true }), /in your wardrobe any more/);
    assert.deepEqual(await planner.wornGarmentIds('2026-03-20'), ['jeans']);
    assert.equal((await planner.history(-1))[0]!.note, 'mine');
  });

  await check('plan: days come back with all their clothes, in the order they were logged', async () => {
    const { planner } = await wardrobe();
    await planner.markWornGarments('2026-03-01', ['shirt', 'jeans', 'jacket'], null, NOW);
    await planner.markWornGarments('2026-03-02', ['jacket'], null, NOW);
    const days = await planner.withClothes(await planner.wornBetween('2026-03-01', '2026-03-31'));
    assert.deepEqual(days.map((d) => d.garments.map((g) => g.id)), [['shirt', 'jeans', 'jacket'], ['jacket']]);
    assert.deepEqual(await planner.withClothes([]), []);
  });

  await check('plan: a day reads back its clothes in the order they were logged', async () => {
    const { planner } = await wardrobe();
    await planner.markWornGarments('2026-03-01', ['shirt', 'jeans', 'jacket'], null, NOW);
    assert.deepEqual(await planner.wornGarmentIds('2026-03-01'), ['shirt', 'jeans', 'jacket']);
  });

  await check('plan: the month shows the first photographed garment of each worn day', async () => {
    const { planner } = await wardrobe();
    await planner.markWornGarments('2026-03-01', ['shirt', 'jeans', 'jacket'], null, NOW);
    await planner.markWornGarments('2026-03-02', ['shirt'], null, NOW);
    await planner.markWornGarments('2026-04-30', ['jeans'], null, NOW);
    assert.deepEqual([...(await planner.photosBetween('2026-03-01', '2026-03-31'))], [['2026-03-01', '/jeans.jpg']]);
  });

  await check('plan: months are whole Monday weeks, and paging months never skips one', () => {
    const march = monthOf('2026-03-17');
    assert.equal(march.length, 42);
    assert.equal(march[0], '2026-02-23');
    assert.equal(march[41], '2026-04-05');
    assert.equal(monthOf('2027-02-10').length, 28); // starts on a Monday, exactly four weeks
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2026-01-31', -2), '2025-11-30');
    assert.equal(addMonths('2024-12-31', 2), '2025-02-28');
  });

  await check('plan: a day says its year only when it is not this one', () => {
    const year = new Date().getFullYear();
    assert.ok(!formatDay(`${year}-01-02`).includes(String(year)));
    assert.ok(formatDay(`${year - 2}-01-02`).includes(String(year - 2)));
  });

  await check('plan: taking back or replacing today takes its clothes out of the wash, and nothing else', async () => {
    const w = await wardrobe();
    const day = '2026-03-09';
    const at = (hour: number, d = 9) => new Date(2026, 2, d, hour).toISOString();
    const washing = async () => (await w.garments.query({ laundryOnly: true })).map((g) => g.id).sort();
    const wear = (ids: string[], hour: number) =>
      recordWear(w, day, day, at(hour), () => w.planner.markWornGarments(day, ids, null, at(hour), { replace: true }));
    await wear(['shirt'], 8);
    assert.deepEqual(await washing(), [], 'off unless asked for');

    await w.prefs.set('auto_laundry', 'true');
    await w.garments.setLaundryMany(['jacket'], at(8, 7));
    await wear(['shirt', 'jacket'], 9);
    assert.deepEqual(await washing(), ['jacket', 'shirt']);
    await wear(['jeans'], 10);
    assert.deepEqual(await washing(), ['jacket', 'jeans'], 'the jacket was in the wash since the 7th');
    assert.equal((await w.garments.getById('shirt'))!.available, 1);
    await assert.rejects(recordWear(w, day, day, at(11), () => w.planner.markWorn(day, 'nope', null, at(11), { replace: true })));
    assert.deepEqual(await washing(), ['jacket', 'jeans'], 'a change that failed moves nothing');
    await recordWear(w, day, '2026-03-10', at(8, 10), () => w.planner.unmarkWorn(day));
    assert.deepEqual(await washing(), ['jacket', 'jeans'], 'an older day says nothing about the wash now');
    await wear(['jeans'], 12);
    await recordWear(w, day, day, at(13), () => w.planner.unmarkWorn(day));
    assert.deepEqual(await washing(), ['jacket']);
  });

  await check('plan: adding a piece renames loose clothes, not a day named after a deleted outfit', async () => {
    const { db, planner } = await wardrobe();
    const name = async (day: string) => (await planner.wornBetween(day, day))[0]!.outfit_name;
    await planner.markWorn('2026-03-01', 'o', null, NOW);
    await db.runAsync("DELETE FROM outfits WHERE id = 'o'");
    await planner.addToDay('2026-03-01', 'jeans', NOW);
    assert.equal(await name('2026-03-01'), 'Office');
    assert.equal((await planner.wornGarmentIds('2026-03-01')).length, 3);
    await planner.markWornGarments('2026-03-02', ['shirt'], null, NOW);
    await planner.addToDay('2026-03-02', 'jeans', NOW);
    assert.equal(await name('2026-03-02'), 'shirt + 1 more');
  });

  await check('plan: clothes without a category are counted, and laundry can go back with its first date', async () => {
    const { db, garments } = await wardrobe();
    await db.runAsync("UPDATE garments SET class_id = NULL WHERE id = 'jeans'");
    assert.deepEqual((await garments.countByMacro()).map((m) => [m.parent_category === null, m.n]), [[false, 2], [true, 1]]);
    await garments.setLaundryMany(['jeans'], NOW, '2025-12-20T09:00:00.000Z');
    const jeans = (await garments.getById('jeans'))!;
    assert.deepEqual([jeans.laundry_since, jeans.updated_at], ['2025-12-20T09:00:00.000Z', NOW]);
  });
}
