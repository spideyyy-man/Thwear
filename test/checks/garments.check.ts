import assert from 'node:assert/strict';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { seedTaxonomy } from '../../src/taxonomy/taxonomy';
import { GarmentRepository } from '../../src/features/garments/repository';
import { repairWait } from '../../src/features/garments/display';
import { garmentEditChanges, garmentEditForm, validateGarmentEdit } from '../../src/features/garments/edit';
import { centsToPriceText, formatMoney, parsePriceToCents } from '../../src/features/garments/money';

const NOW = '2026-01-01T00:00:00.000Z';

async function setup() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  const garments = new GarmentRepository(db);
  const add = (id: string, image_path: string | null = null) =>
    garments.create({ id, class_id: 101, name: id, color: 'Navy', image_path, bytes: image_path ? 10 : null, created_at: NOW, updated_at: NOW });
  return { garments, add };
}

export default async function (check: Check) {
  await check('money: grouped prices are read whole', () => {
    const cases: [string, number][] = [
      ['1,299.00', 129900], ['1.299,00', 129900], ['1 299', 129900], ['1\xa0299,5', 129950], ["1'299.50", 129950],
      ['1,29,999', 12999900], ['12,34,567.50', 123456750], ['1,234,567', 123456700], ['1.234.567', 123456700], ['49,99', 4999],
    ];
    for (const [text, cents] of cases) for (const mark of [',', '.']) assert.equal(parsePriceToCents(text, null, mark), cents, text);
  });

  await check('money: one mark before three digits follows the region, and unclear amounts are refused', () => {
    assert.equal(parsePriceToCents('1,299', null, ','), 129900);
    assert.equal(parsePriceToCents('1.299', null, '.'), 129900);
    for (const [text, mark] of [['1.299', ','], ['1,299', '.'], ['1,299', ' '], ['12.500', ',']] as const) {
      assert.equal(parsePriceToCents(text, null, mark), 'invalid', `${text} with ${mark}`);
    }
    for (const text of ['49 99', '0,999', '1,2999', '1,299 000', '1,299,00', '1.299.00', '1,,299', '1,299.000', '5.', '.99', '-5']) {
      assert.equal(parsePriceToCents(text, null, ','), 'invalid', text);
    }
  });

  await check('money: yen has no decimals, typed or shown', () => {
    assert.equal(parsePriceToCents('5000', 'JPY'), 500000);
    assert.equal(parsePriceToCents('5000.00', 'jpy'), 500000);
    assert.equal(parsePriceToCents('5000.50', 'JPY'), 'invalid');
    assert.equal(formatMoney(50000, 'JPY'), '500 JPY');
    assert.equal(formatMoney(129900, 'USD'), `${(1299).toLocaleString(undefined, { minimumFractionDigits: 2 })} USD`);
    // What the edit form shows must read back as the same amount in every region.
    for (const [cents, code, text] of [[500000, 'JPY', '5000'], [129900, 'USD', '1299.00'], [129950, 'USD', '1299.50']] as const) {
      assert.equal(centsToPriceText(cents, code), text);
      for (const mark of [',', '.']) assert.equal(parsePriceToCents(text, code, mark), cents);
    }
  });

  await check('money: switching a priced garment to yen refuses leftover decimals', async () => {
    const { garments, add } = await setup();
    await add('a');
    await garments.update('a', { purchase_price_cents: 4999, purchase_currency: 'USD' }, NOW);
    const before = garmentEditForm((await garments.getById('a'))!, {});
    const after = { ...before, currency: 'JPY' };
    assert.equal(validateGarmentEdit(garmentEditChanges(before, after), after).ok, false);
  });

  await check('photo: replacing keeps the old file for undo, and undo hands back the new one', async () => {
    const { garments, add } = await setup();
    await add('a', '/old.jpg');
    const first = await garments.replaceImage('a', '/cropped.jpg', 5, NOW);
    assert.deepEqual(first, { orphanImagePath: '/old.jpg', previous: { image_path: '/old.jpg', bytes: 10 } });
    // A copy made before Undo shares the cropped file, so undoing must not remove it.
    await garments.duplicate('a', 'b', NOW);
    assert.equal((await garments.replaceImage('a', '/old.jpg', 10, NOW)).orphanImagePath, null);
    const again = await garments.replaceImage('a', '/rotated.jpg', 5, NOW);
    assert.equal((await garments.replaceImage('a', again.previous.image_path, again.previous.bytes, NOW)).orphanImagePath, '/rotated.jpg');
    assert.equal((await garments.getById('a'))?.image_path, '/old.jpg');
  });

  await check('mending: oldest first, without retired pieces; fixed and copied pieces are clear', async () => {
    const { garments, add } = await setup();
    for (const id of ['a', 'b', 'c']) await add(id);
    await garments.setRepair('a', { note: ' missing button ', since: '2026-01-05T10:00:00.000Z' }, NOW);
    await garments.setRepair('b', { note: '  ', since: '2026-01-02T10:00:00.000Z' }, NOW);
    await garments.setRepair('c', { note: 'hem', since: '2026-01-01T10:00:00.000Z' }, NOW);
    await garments.retire('c', 'Donated', NOW);
    assert.deepEqual((await garments.mending()).map((g) => [g.id, g.repair]), [['b', 'Needs repair'], ['a', 'missing button']]);
    await garments.duplicate('a', 'copy', NOW);
    assert.deepEqual(await garments.getAttributes('copy'), {});
    await garments.setRepair('a', null, NOW);
    assert.deepEqual(await garments.getAttributes('a'), {});
    assert.deepEqual((await garments.mending()).map((g) => g.id), ['b']);
  });

  await check('mending: the wait counts whole local days', () => {
    const now = new Date(2026, 0, 5, 9);
    assert.equal(repairWait(new Date(2026, 0, 5, 1).toISOString(), now), 'Added today');
    assert.equal(repairWait(new Date(2026, 0, 4, 23).toISOString(), now), 'Waiting 1 day');
    assert.equal(repairWait(new Date(2026, 0, 2).toISOString(), now), 'Waiting 3 days');
    assert.equal(repairWait(undefined, now), null);
  });
}
