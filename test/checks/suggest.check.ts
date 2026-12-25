import assert from 'node:assert/strict';
import type { Check } from './run';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate, MIGRATIONS } from '../../src/db/migrations';
import { seedTaxonomy, GARMENT_CLASSES } from '../../src/taxonomy/taxonomy';
import { GarmentRepository } from '../../src/features/garments/repository';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { PlannerRepository } from '../../src/features/planner/repository';
import { createBackup, mergeBackup, restoreBackup, type BackupFiles } from '../../src/features/backup/backup';
import { ZipWriter, readZipEntries, readZipEntry, type ByteReader } from '../../src/features/backup/zip';
import { snapshotGarments } from '../../src/features/undo/snapshot';
import { allLooks, pairKey, suggest, type Piece, type SuggestOptions } from '../../src/features/suggest/engine';
import { formatTemperature, parseTemperature } from '../../src/features/suggest/temperature';
import { blockPair, clearBlockedPairs, loadBlockedPairs, loadSuggestData, outfitReasons, readyOutfits, unblockPair } from '../../src/features/suggest/repository';

const NOW = '2026-03-01T10:00:00.000Z';
const TODAY = '2026-03-10';
const idOf = (kind: string) => GARMENT_CLASSES.find((c) => c.name === kind)!.id;
const item = (id: string, kind: string, color: string | null = 'White', lastWorn: string | null = null, pattern: string | null = null): Piece => ({
  id, name: id, color, class_id: idOf(kind), lastWorn, pattern,
});
/** A repeatable random. */
const rolls = (seed = 1) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const look = (items: Piece[], o: Partial<SuggestOptions> = {}) => suggest(items, { today: TODAY, random: rolls(), ...o });
const ids = (r: ReturnType<typeof look>) => r.look?.pieces.map((p) => p.id).sort() ?? null;

async function fresh() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  const garments = new GarmentRepository(db);
  const add = (id: string, kind: string, color = 'White') =>
    garments.create({ id, class_id: idOf(kind), name: id, color, created_at: NOW, updated_at: NOW });
  return { db, garments, add, outfits: new OutfitRepository(db), planner: new PlannerRepository(db) };
}

const reader = (b: Uint8Array): ByteReader => ({ size: b.length, read: async (offset, length) => b.subarray(offset, offset + length) });
const noFiles: BackupFiles = {
  readFile: async () => null, writeFile: async () => {}, makeDir: async () => {}, deleteDir: async () => {}, deleteFile: async () => {},
};
async function zipped(fill: (zip: ZipWriter) => Promise<unknown>): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await fill(new ZipWriter({ write: async (b) => void chunks.push(b.slice()) }));
  return new Uint8Array(Buffer.concat(chunks));
}
async function backupOf(db: NodeSqliteDB): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  await createBackup(db, noFiles, { write: async (b) => void chunks.push(b.slice()) }, { appVersion: 'test', exportedAt: NOW });
  return new Uint8Array(Buffer.concat(chunks));
}

export default async function (check: Check) {
  await check('suggest: a top with a bottom or one piece, with shoes; nothing from an empty or one-sided closet', () => {
    assert.deepEqual(look([]), { look: null, blocked: false });
    assert.equal(ids(look([item('tee', 't_shirt'), item('shoes', 'sneakers')])), null);
    assert.equal(ids(look([{ ...item('odd', 't_shirt'), class_id: null }, item('jeans', 'jeans')])), null);
    assert.deepEqual(ids(look([item('tee', 't_shirt'), item('jeans', 'jeans'), item('coat', 'coat_overcoat'), item('shoes', 'sneakers')])), ['jeans', 'shoes', 'tee']);
    assert.deepEqual(ids(look([item('tee', 't_shirt'), item('jeans', 'jeans'), item('coat', 'coat_overcoat')], { layer: true })), ['coat', 'jeans', 'tee']);
    const dress = look([item('dress', 'dress', 'Red')]);
    assert.deepEqual(ids(dress), ['dress']);
    assert.deepEqual(dress.look!.reasons, ['No wear recorded yet for dress.'], 'one garment makes no colour claim');
  });

  await check('suggest: kurtas need a bottom, and dupattas, choli blouses and Nehru jackets are never a look alone', () => {
    for (const kind of ['kurta', 'kurti', 'dupatta', 'nehru_jacket', 'blouse_choli', 'dhoti']) assert.equal(ids(look([item('x', kind)])), null, kind);
    assert.deepEqual(ids(look([item('kurta', 'kurta'), item('dhoti', 'dhoti'), item('nehru', 'nehru_jacket'), item('dupatta', 'dupatta')])), ['dhoti', 'kurta', 'nehru']);
    assert.deepEqual(ids(look([item('saree', 'saree'), item('choli', 'blouse_choli')])), ['choli', 'saree']);
    assert.equal(ids(look([item('tee', 't_shirt'), item('dhoti', 'dhoti')])), null);
    assert.equal(ids(look([item('kurta', 'kurta'), item('shorts', 'shorts')])), null);
  });

  await check('suggest: the same random gives the same look', () => {
    const closet = [...'abcdef'].flatMap((c) => [item('t' + c, 't_shirt'), item('b' + c, 'chinos', 'Khaki'), item('s' + c, 'sneakers')]);
    for (const seed of [1, 2, 3]) assert.deepEqual(look(closet, { random: rolls(seed) }), look(closet, { random: rolls(seed) }));
    assert.equal(look(closet, { random: () => 0 }).look!.pieces.length, 3);
  });

  await check('suggest: temperature picks the clothes, adds a layer below 16, and never a thin shoe in the cold', () => {
    const closet = [
      item('tee', 't_shirt'), item('tank', 'tank_camisole'), item('sweater', 'sweater_pullover'), item('jeans', 'jeans'), item('shorts', 'shorts'),
      item('coat', 'coat_overcoat', 'Black'), item('sandals', 'sandals'), item('boots', 'boots'),
    ];
    for (let seed = 1; seed < 30; seed++) {
      const cold = look(closet, { temperature: 5, random: rolls(seed) });
      const worn = ids(cold)!;
      assert.ok(worn.includes('coat') && worn.includes('boots') && worn.includes('jeans') && !worn.includes('tank'), worn.join());
      assert.ok(cold.look!.reasons.includes('For 5°C, an extra layer: coat.'));
      const hot = look(closet, { temperature: 32, random: rolls(seed), unit: 'F' });
      const light = ids(hot)!;
      assert.ok(light.includes('shorts') && light.includes('sandals') && !light.includes('sweater') && !light.includes('coat'), light.join());
      assert.ok(hot.look!.reasons.includes('No warm layers, for 90°F.'));
    }
    const thin = look([item('tee', 't_shirt'), item('jeans', 'jeans'), item('sandals', 'sandals')], { temperature: 5 });
    assert.deepEqual(ids(thin), ['jeans', 'tee']);
    assert.deepEqual(thin.look!.notes, ['No layer you can wear now goes with this look.']);
  });

  await check('suggest: an impossible request leaves out the occasion first, then the temperature, and says so', () => {
    const casual = [item('tee', 't_shirt'), item('shorts', 'shorts')];
    const formal = look(casual, { occasion: 'Formal', temperature: 25 }).look!;
    assert.deepEqual(formal.notes, ['Nothing you can wear now makes a look for Formal at 25°C, so the occasion was left out.']);
    assert.equal(formal.suitsOccasion, false);
    assert.ok(!formal.reasons.some((r) => r.includes('Formal')));
    const cold = look(casual, { occasion: 'Casual', temperature: 18 }).look!;
    assert.deepEqual(cold.notes, ['Nothing you can wear now makes a look for Casual at 18°C, so the temperature was left out.']);
    assert.ok(cold.reasons.includes('Every piece suits Casual.') && !cold.reasons.some((r) => r.includes('18')));
    assert.match(look(casual, { occasion: 'Formal', temperature: 18 }).look!.notes[0]!, /the occasion and the temperature were left out/);
    assert.deepEqual(look(casual, { occasion: 'Casual', temperature: 25 }).look!.notes, []);
  });

  await check('suggest: reasons about colour are true, and unknown colours make no claim', () => {
    const why = (a: string | null, b: string | null, kind = 'chinos') => look([item('a', 't_shirt', a), item('b', kind, b)]).look!.reasons[0];
    assert.equal(why('Navy', 'Beige'), 'Navy and beige are neutrals that go together.');
    assert.equal(why('green', ' White '), 'Green is the one accent, with white.');
    assert.equal(why('White', 'Blue', 'jeans'), 'White and blue denim are neutrals that go together.');
    assert.equal(why('Navy', 'Navy'), 'Everything is navy.');
    assert.equal(why('Orange', 'Red'), 'Orange and red are close on the colour wheel.');
    assert.equal(why('Orange', 'Blue'), 'Orange and blue are opposites on the colour wheel.');
    for (const [a, b] of [['Red', 'Green'], ['Sparkle', 'Navy'], [null, 'Navy']] as const) assert.equal(why(a, b), 'No wear recorded yet for a.');
    // The choice is among the best five, so with five good looks a clash or a second pattern never wins.
    const worn = '2026-03-01';
    const good = Array.from({ length: 5 }, (_, i) => item('ok' + i, 'chinos', 'Navy', worn, 'Solid'));
    for (const [top, odd] of [
      [item('top', 't_shirt', 'Red', worn), item('odd', 'chinos', 'Green', worn)],
      [item('top', 't_shirt', 'White', worn, 'Striped'), item('odd', 'chinos', 'Navy', worn, 'Checked')],
      [item('top', 'formal_shirt', 'White', worn), item('odd', 'joggers_trackpants', 'Navy', worn)],
    ] as const) {
      for (let seed = 1; seed < 40; seed++) assert.ok(!ids(look([top, odd, ...good], { random: rolls(seed) }))!.includes('odd'));
    }
  });

  await check('suggest: clothes worn in the last two days rest while there is a choice', () => {
    const closet = [item('worn', 't_shirt', 'White', '2026-03-09'), item('rested', 't_shirt', 'White', '2026-01-28'), item('jeans', 'jeans', 'Navy', '2026-02-01')];
    for (let seed = 1; seed < 20; seed++) assert.deepEqual(ids(look(closet, { random: rolls(seed) })), ['jeans', 'rested']);
    assert.ok(look(closet).look!.reasons.includes('rested: not worn for 41 days.'));
    assert.deepEqual(ids(look([closet[0]!, closet[2]!])), ['jeans', 'worn']);
  });

  await check('suggest: blocked pairs never appear, shoes and layers included, and being blocked out is reported', () => {
    const closet = [item('t1', 't_shirt'), item('t2', 't_shirt'), item('b1', 'chinos'), item('b2', 'chinos'), item('shoes', 'sneakers'), item('coat', 'coat_overcoat')];
    const blocked = new Set([pairKey('b1', 't1'), pairKey('t2', 'b2'), pairKey('t1', 'shoes'), pairKey('coat', 'b1')]);
    for (let seed = 1; seed < 60; seed++) {
      const worn = ids(look(closet, { blocked, layer: true, random: rolls(seed) }))!;
      for (const pair of blocked) assert.ok(!pair.split('|').every((id) => worn.includes(id)), `${pair} in ${worn}`);
    }
    for (const t of ['t1', 't2']) for (const b of ['b1', 'b2']) blocked.add(pairKey(t, b));
    assert.deepEqual(look(closet, { blocked }), { look: null, blocked: true });
    assert.deepEqual(look([item('t', 't_shirt')], { blocked }), { look: null, blocked: false });
    // One allowed pair among 2,500 is found even when chance misses it.
    const many = Array.from({ length: 50 }, (_, i) => [item('T' + i, 't_shirt'), item('B' + i, 'chinos')]).flat();
    const most = new Set(many.flatMap((t) => many.map((b) => pairKey(t.id, b.id))));
    most.delete(pairKey('T31', 'B17'));
    assert.deepEqual(ids(look(many, { blocked: most })), ['B17', 'T31']);
  });

  await check('suggest: Another goes through every look before repeating, and never repeats at once', () => {
    const closet = [item('t1', 't_shirt'), item('t2', 't_shirt'), item('b1', 'chinos'), item('b2', 'chinos'), item('dress', 'dress')];
    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      const next = look(closet, { seen, random: rolls(i + 1) }).look!.key;
      assert.notEqual(next, seen.at(-1));
      seen.push(next);
    }
    assert.equal(new Set(seen.slice(0, 5)).size, 5);
  });

  await check('suggest: the warmest layers in the cold, never a light one or a raincoat while a coat is there', () => {
    const base = [item('shirt', 'casual_shirt'), item('tee', 't_shirt'), item('trousers', 'chinos', 'Navy')];
    const light = ['blazer', 'cardigan', 'waistcoat_vest', 'raincoat', 'jacket'].map((kind) => item(kind, kind, 'Grey'));
    for (let seed = 1; seed < 30; seed++) {
      const cold = look([...base, ...light, item('coat', 'coat_overcoat', 'Black')], { temperature: -5, random: rolls(seed) }).look!;
      assert.ok(cold.pieces.some((p) => p.id === 'coat') && !cold.notes.length, cold.key);
      const best = look([...base, ...light], { temperature: -5, random: rolls(seed) }).look!;
      assert.ok(best.pieces.some((p) => p.id === 'jacket'), 'the warmest there is');
      assert.deepEqual(best.notes, ['This layer may be too light for -5°C.']);
      assert.ok(!best.reasons.some((r) => r.includes('layer')));
    }
    assert.deepEqual(ids(look([base[0]!, base[2]!, light[3]!], { temperature: 12 })), ['raincoat', 'shirt', 'trousers']);
    // A small closet: the look without a layer is not drawn while a layered one is left.
    const few = [item('shirt', 'casual_shirt'), item('jeans', 'jeans', 'Blue'), item('saree', 'saree', 'Beige'), item('jacket', 'jacket', 'Black')];
    for (let seed = 1; seed < 20; seed++) assert.deepEqual(ids(look(few, { temperature: 5, random: rolls(seed) })), ['jacket', 'jeans', 'shirt']);
  });

  await check('suggest: seasons and occasions are not mixed while there is a choice, and layers go over what they fit', () => {
    const closet = [
      item('sweater', 'sweater_pullover'), item('shirt', 'casual_shirt'), item('shorts', 'shorts', 'Navy'), item('chinos', 'chinos', 'Navy'),
      item('flipflops', 'slippers_flipflops', 'Black'), item('shoes', 'casual_shoes'), item('coat', 'coat_overcoat', 'Black'),
    ];
    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      const next = look(closet, { seen, layer: i % 2 === 1, random: rolls(i + 1) }).look!;
      const worn = next.pieces.map((p) => p.id);
      assert.ok(!(worn.includes('shorts') && (worn.includes('sweater') || worn.includes('coat'))), worn.join());
      seen.push(next.key);
    }
    // Shown when it is all there is.
    assert.deepEqual(ids(look([item('sweater', 'sweater_pullover'), item('shorts', 'shorts')])), ['shorts', 'sweater']);
    assert.deepEqual(ids(look([item('kurti', 'kurti'), item('dhoti', 'dhoti')])), null);
    const over = (kind: string, layer: string) => ids(look([item('x', kind), item('b', 'trousers_formal'), item('layer', layer)], { layer: true }))!.includes('layer');
    assert.deepEqual([over('sweater_pullover', 'cardigan'), over('sweater_pullover', 'waistcoat_vest'), over('kurta', 'blazer')], [false, false, false]);
    assert.deepEqual([over('formal_shirt', 'cardigan'), over('formal_shirt', 'waistcoat_vest'), over('formal_shirt', 'blazer')], [true, true, true]);
    const nehru = look([item('kurta', 'kurta'), item('pyjama', 'churidar_pyjama'), item('nehru', 'nehru_jacket'), item('cardigan', 'cardigan')], { temperature: 14 }).look!;
    assert.deepEqual(nehru.pieces.map((p) => p.id), ['kurta', 'pyjama', 'nehru'], 'a Nehru jacket is the layer');
    assert.deepEqual(nehru.notes, []);
  });

  await check('suggest: says when there is no other look, and goes on to clothes worn lately before repeating', () => {
    const tee = item('tee', 't_shirt');
    const jeans = item('jeans', 'jeans', 'Blue');
    assert.equal(look([tee, jeans, item('s1', 'sneakers'), item('s2', 'casual_shoes')]).look!.only, true);
    const two = [tee, jeans, item('worn', 't_shirt', 'White', '2026-03-09')];
    const first = look(two).look!;
    assert.deepEqual([first.key, first.only], ['tee|jeans', false]);
    assert.equal(look(two, { seen: [first.key] }).look!.key, 'worn|jeans');
    // Two looks among sixty tees that go with neither dhoti: chance alone misses one of them.
    const few = [...Array.from({ length: 60 }, (_, i) => item(`tee${i}`, 't_shirt')), item('kurta', 'kurta'), item('d1', 'dhoti'), item('d2', 'dhoti')];
    for (let seed = 1; seed <= 20; seed++) assert.equal(look(few, { random: rolls(seed) }).look!.only, false);
  });

  await check('suggest: once every look was shown they come round in the same order', () => {
    const closet = [...['a', 'b', 'c', 'd'].map((id) => item(id, 't_shirt')), ...['x', 'y', 'z'].map((id) => item(id, 'jeans', 'Blue'))];
    const seen: string[] = [];
    for (let i = 0; i < 36; i++) seen.push(look(closet, { seen, random: rolls(i + 1) }).look!.key);
    assert.equal(new Set(seen.slice(0, 12)).size, 12);
    assert.deepEqual([seen.slice(12, 24), seen.slice(24)], [seen.slice(0, 12), seen.slice(0, 12)]);
  });

  await check('suggest: 700 sweaters with 700 shorts, which never go together, stay quick', () => {
    const closet = Array.from({ length: 1400 }, (_, i) => item('g' + i, i % 2 ? 'sweater_pullover' : 'shorts'));
    const ms = Math.min(
      ...[1, 2, 3].map((seed) => {
        const start = performance.now();
        assert.ok(look(closet, { random: rolls(seed) }).look);
        return performance.now() - start;
      }),
    );
    console.log(`      suggest from 700 sweaters and 700 shorts: ${ms.toFixed(0)} ms`);
    assert.ok(ms < 400, `took ${ms.toFixed(0)} ms`);
  });

  await check('suggest: 500 garments answer within 200 ms, with a heavy block list too', () => {
    const kinds = ['t_shirt', 'casual_shirt', 'jeans', 'chinos', 'dress', 'jacket', 'coat_overcoat', 'sneakers', 'boots', 'kurta'];
    const colors = ['White', 'Navy', 'Red', 'Green', 'Olive', 'Mystery'];
    const closet = Array.from({ length: 500 }, (_, i) => item('g' + i, kinds[i % kinds.length]!, colors[i % colors.length]!, i % 3 ? null : '2026-02-01'));
    const blocked = new Set(Array.from({ length: 3000 }, (_, i) => pairKey('g' + (i % 500), 'g' + ((i * 7) % 499))));
    look(closet, { occasion: 'Casual', temperature: 8 }); // warm up
    // The quickest of five: a stall from another process says nothing about this code.
    const ms = Math.min(
      ...[1, 2, 3, 4, 5].map((seed) => {
        const start = performance.now();
        look(closet, { occasion: 'Casual', temperature: 8, blocked, random: rolls(seed) });
        return performance.now() - start;
      }),
    );
    console.log(`      suggest from 500 garments: ${ms.toFixed(0)} ms`);
    assert.ok(ms < 200, `took ${ms.toFixed(0)} ms`);
  });

  await check('packing looks: counts every look, takes turns with shoes, names what fits none and what is missing', () => {
    const trip = [item('t1', 't_shirt'), item('t2', 'casual_shirt'), item('b1', 'chinos', 'Navy'), item('b2', 'jeans', 'Blue'), item('dress', 'dress'), item('s1', 'sneakers'), item('s2', 'boots'), item('coat', 'coat_overcoat'), item('dhoti', 'dhoti'), item('belt', 'belt')];
    const book = allLooks(trip);
    assert.equal(book.count, 5);
    assert.equal(book.looks.length, 5);
    assert.deepEqual(book.unused.map((p) => p.id), ['dhoti']);
    assert.ok(['s1', 's2'].every((id) => book.looks.some((l) => l.pieces.some((p) => p.id === id))));
    assert.equal(allLooks(trip, new Set([pairKey('t1', 'b1')])).count, 4);
    assert.equal(allLooks([item('t', 't_shirt'), item('s', 'sneakers')]).advice, 'Add a bottom to make looks.');
    assert.equal(allLooks([item('b', 'jeans')]).advice, 'Add a top to make looks.');
    assert.match(allLooks([]).advice!, /a dress/);
    const big = allLooks(Array.from({ length: 40 }, (_, i) => item('x' + i, i % 2 ? 't_shirt' : 'jeans')));
    assert.deepEqual([big.count, big.looks.length], [400, 200]);
  });

  await check('packing looks: only looks somebody would wear, each with the shoes that suit it', () => {
    const trip = [item('shirt', 'formal_shirt'), item('tee', 't_shirt'), item('trousers', 'trousers_formal', 'Grey'), item('shorts', 'shorts', 'Navy'), item('formal', 'formal_shoes', 'Black'), item('sport', 'sports_shoes', 'Orange'), item('flipflops', 'slippers_flipflops', 'Black')];
    const book = allLooks(trip);
    assert.equal(book.count, 2);
    assert.ok(book.looks.some((l) => l.key === 'shirt|trousers|formal'));
    const casual = book.looks.find((l) => l.key.startsWith('tee|shorts|'))!.pieces[2]!.id;
    assert.deepEqual(book.unused.map((p) => p.id), ['sport', 'flipflops'].filter((id) => id !== casual), 'unused is what no look shows');
    assert.match(allLooks([item('shirt', 'formal_shirt'), item('shorts', 'shorts')]).advice!, /do not go together/);
  });

  await check('temperature: whole degrees in either unit, nothing implausible', () => {
    assert.deepEqual(['', ' 21 ', '-5', '−5', '21.5', 'warm', '80'].map((v) => parseTemperature(v, 'C')), [null, 21, -5, -5, 'invalid', 'invalid', 'invalid']);
    assert.equal(parseTemperature('50', 'F'), 10);
    for (let f = -50; f <= 130; f++) assert.equal(formatTemperature(parseTemperature(String(f), 'F') as number, 'F'), `${f}°F`);
  });

  await check('suggest data: only owned, available, mended clothes; saved outfits say what holds them up', async () => {
    const c = await fresh();
    for (const [id, kind] of [['tee', 't_shirt'], ['jeans', 'jeans'], ['wash', 't_shirt'], ['torn', 't_shirt'], ['sold', 't_shirt'], ['away', 't_shirt']] as const) await c.add(id, kind);
    await c.garments.setLaundryMany(['wash'], NOW);
    await c.db.runAsync("INSERT INTO garment_attributes (id, garment_id, key, value) VALUES ('r', 'torn', 'repair', 'missing button')");
    await c.garments.retire('sold', 'Sold', NOW);
    await c.garments.setAvailable('away', false, NOW);
    const save = (id: string, pieces: string[], occasion: string | null = null) => c.outfits.create({ id, name: id, occasion, created_at: NOW, updated_at: NOW }, pieces);
    assert.match(readyOutfits((await loadSuggestData(c.db)).outfits).why!, /not saved an outfit/);
    await save('Office', ['wash', 'jeans'], 'Work');
    await save('Mess', ['wash', 'torn', 'sold'], 'Work');
    await save('Old', ['tee', 'jeans'], 'Casual');
    await save('New', ['tee', 'jeans']);
    await save('Hidden', ['tee', 'jeans']);
    await c.outfits.archive('Hidden', NOW);
    await c.planner.markWorn('2026-02-08', 'Old', null, NOW);
    const data = await loadSuggestData(c.db);
    assert.deepEqual(data.closet.map((g) => g.id).sort(), ['jeans', 'tee']);
    assert.equal(data.closet.find((g) => g.id === 'tee')!.lastWorn, '2026-02-08');
    const all = readyOutfits(data.outfits);
    assert.deepEqual(all.ready.map((o) => o.name), ['New', 'Old']);
    assert.deepEqual(outfitReasons(all.ready[1]!, TODAY), ['Last worn 30 days ago.', 'Saved for Casual.']);
    assert.deepEqual(readyOutfits(data.outfits, { occasion: 'Casual' }).ready.map((o) => o.name), ['Old']);
    assert.equal(readyOutfits(data.outfits, { occasion: 'Work' }).why, 'The closest is Office, held up by this: wash: in the wash.');
    assert.match(readyOutfits(data.outfits, { occasion: 'Party' }).why!, /marked Party/);
    assert.deepEqual(readyOutfits(data.outfits, { blocked: new Set([pairKey('jeans', 'tee')]) }).ready, []);
  });

  await check('blocked pairs: stored once either way round, undoable, and gone with the garment until its delete is undone', async () => {
    const c = await fresh();
    for (const id of ['a', 'b', 'c']) await c.add(id, 't_shirt');
    await blockPair(c.db, 'b', 'a', NOW);
    await blockPair(c.db, 'a', 'b', NOW);
    await blockPair(c.db, 'c', 'a', NOW);
    assert.deepEqual([...(await loadBlockedPairs(c.db))].sort(), ['a|b', 'a|c']);
    await unblockPair(c.db, 'c', 'a');
    const undoClear = await clearBlockedPairs(c.db);
    assert.equal((await loadBlockedPairs(c.db)).size, 0);
    await undoClear();
    for (const id of ['a', 'b']) {
      const undoDelete = await snapshotGarments(c.db, [id]);
      await c.garments.remove(id);
      assert.equal((await loadBlockedPairs(c.db)).size, 0);
      await undoDelete();
      assert.deepEqual([...(await loadBlockedPairs(c.db))], ['a|b']);
    }
    await c.garments.remove('a');
    await blockPair(c.db, 'a', 'b', NOW);
    assert.equal((await loadBlockedPairs(c.db)).size, 0, 'a late undo cannot fail on a deleted garment');
  });

  await check('blocked pairs: survive backup, merge only with new garments, and a schema 14 backup still restores', async () => {
    const c = await fresh();
    for (const id of ['a', 'b', 'c']) await c.add(id, 't_shirt');
    await blockPair(c.db, 'a', 'b', NOW);
    await blockPair(c.db, 'b', 'c', NOW);
    const bytes = await backupOf(c.db);

    const replaced = await fresh();
    await replaced.add('other', 'jeans');
    await restoreBackup(replaced.db, noFiles, reader(bytes), 'file:///x/', '1');
    assert.deepEqual([...(await loadBlockedPairs(replaced.db))].sort(), ['a|b', 'b|c']);

    const merged = await fresh();
    for (const id of ['a', 'b']) await merged.add(id, 't_shirt');
    await mergeBackup(merged.db, noFiles, reader(bytes), 'file:///x/', '1');
    assert.deepEqual([...(await loadBlockedPairs(merged.db))], ['b|c'], 'a pair allowed again on this device stays allowed');

    const entries = await readZipEntries(reader(bytes));
    const json = async (name: string) => JSON.parse(new TextDecoder().decode(await readZipEntry(reader(bytes), entries.get(name)!)));
    const [data, manifest] = [await json('data.json'), await json('manifest.json')];
    delete data.blocked_pairs;
    delete manifest.counts.blocked_pairs;
    manifest.schemaVersion = 14;
    const old = await zipped(async (zip) => {
      await zip.add('data.json', new TextEncoder().encode(JSON.stringify(data)));
      await zip.add('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)));
      await zip.finish();
    });
    for (const load of [restoreBackup, mergeBackup]) {
      const target = await fresh();
      await load(target.db, noFiles, reader(old), 'file:///x/', '1');
      assert.equal(await target.garments.count(), 3);
      assert.equal((await loadBlockedPairs(target.db)).size, 0);
    }
  });

  await check('blocked pairs: a version 14 database upgrades with its clothes', async () => {
    const db = new NodeSqliteDB();
    for (const m of MIGRATIONS.filter((x) => x.version <= 14)) await db.execAsync(m.up);
    await db.execAsync('PRAGMA user_version = 14');
    await seedTaxonomy(db);
    const garments = new GarmentRepository(db);
    for (const id of ['a', 'b']) await garments.create({ id, name: id, created_at: NOW, updated_at: NOW });
    await migrate(db);
    await blockPair(db, 'a', 'b', NOW);
    assert.deepEqual([(await loadBlockedPairs(db)).size, await garments.count()], [1, 2]);
  });
}
