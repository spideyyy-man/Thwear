import assert from 'node:assert/strict';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { PICTURE, fitWhole, pictureLayout } from '../../src/features/outfits/picture';
import { bodySurface, garmentSurface, topEase, type Surface } from '../../src/features/studio/figure';
import { BODY_MODELS, bodyModel, type Shape } from '../../src/features/studio/models';
import type { Check } from './run';

const NOW = '2026-01-01T00:00:00.000Z';
const STEP = 0.01;

/** The nearest surface seen from straight ahead, on a 1 cm grid: "column,row" to depth. */
function seenFromFront(s: Surface): Map<string, number> {
  const seen = new Map<string, number>();
  const [p, n] = [s.position, s.index];
  for (let t = 0; t < n.length; t += 3) {
    const [a, b, c] = [n[t]! * 3, n[t + 1]! * 3, n[t + 2]! * 3];
    const [ax, ay, bx, by, cx, cy] = [p[a]!, p[a + 1]!, p[b]!, p[b + 1]!, p[c]!, p[c + 1]!];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (area <= 0) continue; // faces away
    for (let i = Math.ceil(Math.min(ax, bx, cx) / STEP); i * STEP <= Math.max(ax, bx, cx); i++) {
      for (let j = Math.ceil(Math.min(ay, by, cy) / STEP); j * STEP <= Math.max(ay, by, cy); j++) {
        const v = ((i * STEP - ax) * (cy - ay) - (cx - ax) * (j * STEP - ay)) / area;
        const w = ((bx - ax) * (j * STEP - ay) - (i * STEP - ax) * (by - ay)) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const z = p[a + 2]! * (1 - v - w) + p[b + 2]! * v + p[c + 2]! * w;
        const key = `${i},${j}`;
        if (z > (seen.get(key) ?? -Infinity)) seen.set(key, z);
      }
    }
  }
  return seen;
}

/** Points between two heights and near the middle where `under` shows through `over`. */
function pokesThrough(under: Surface, over: Surface, from: number, to: number, halfWidth: number): number {
  const top = seenFromFront(over);
  let count = 0;
  let checked = 0;
  for (const [key, z] of seenFromFront(under)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    if (j * STEP < from || j * STEP > to || Math.abs(i * STEP) > halfWidth) continue;
    checked++;
    if (!(z < (top.get(key) ?? -Infinity))) count++;
  }
  assert.ok(checked > 50, 'the check must look at something');
  return count;
}

/** Edges used by one triangle only. A closed surface has none. */
function openEdges(s: Surface): number {
  const ids = new Map<string, number>();
  const id = Array.from({ length: s.position.length / 3 }, (_, i) => {
    const key = [0, 1, 2].map((e) => Math.round(s.position[i * 3 + e]! * 1e5) + 0).join();
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
  const edges = new Map<string, number>();
  for (let t = 0; t < s.index.length; t += 3) {
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
      const [p, q] = [id[s.index[t + a]!]!, id[s.index[t + b]!]!];
      if (p !== q) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
    }
  }
  return [...edges].filter(([key, n]) => edges.get(key.split('>').reverse().join('>')) !== n).length;
}

export default async function (check: Check) {
  await check('outfit photo: undo brings the old photo back and reports the new one as unused', async () => {
    const db = new NodeSqliteDB();
    await migrate(db);
    const outfits = new OutfitRepository(db);
    await outfits.create({ id: 'o', name: 'Look', image_path: '/old.jpg', created_at: NOW, updated_at: NOW }, []);
    const change = await outfits.setImage('o', '/new.jpg', NOW);
    assert.deepEqual(change, { previousPath: '/old.jpg', orphanImagePath: '/old.jpg' });
    const undone = await outfits.setImage('o', change.previousPath, NOW);
    assert.equal(undone.orphanImagePath, '/new.jpg');
    assert.equal((await outfits.getWithGarments('o'))!.image_path, '/old.jpg');
  });

  await check('outfit picture: every tile is on the card and none overlap', () => {
    for (let clothes = 0; clothes <= 6; clothes++) {
      for (let extras = 0; extras <= 5; extras++) {
        if (!clothes && !extras) continue;
        // Category 6 is footwear, which goes in the side column.
        const items = [...Array(clothes).fill(1), ...Array(extras).fill(6)] as number[];
        const { tiles, more } = pictureLayout(items, (m) => m);
        assert.equal(tiles.length + more, items.length);
        tiles.forEach(({ rect: a }, i) => {
          assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= PICTURE.width && a.y + a.height <= PICTURE.height, `${clothes}+${extras}`);
          for (const { rect: b } of tiles.slice(i + 1)) {
            assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `overlap ${clothes}+${extras}`);
          }
        });
      }
    }
  });

  await check('outfit picture: the whole photo is in the middle of its tile, neither cropped nor stretched', () => {
    const tile = { x: 10, y: 20, width: 300, height: 600 };
    assert.deepEqual(fitWhole(1000, 1000, tile), { x: 10, y: 170, width: 300, height: 300 });
    assert.deepEqual(fitWhole(100, 800, tile), { x: 122.5, y: 20, width: 75, height: 600 });
  });

  await check('3D: each body has the height, waist and hips its model promises', () => {
    for (const b of BODY_MODELS) {
      const { position: p } = bodySurface(b);
      let top = 0;
      const half = { waist: 0, hip: 0 };
      for (let i = 0; i < p.length; i += 3) {
        const f = p[i + 1]! / b.height;
        top = Math.max(top, f);
        // The hand hangs beside the hip, so stop looking just outside the model's own width.
        if (Math.abs(f - 0.62) < 0.005 && p[i]! < b.waist * 1.15) half.waist = Math.max(half.waist, p[i]!);
        if (Math.abs(f - 0.52) < 0.005 && p[i]! < b.hip * 1.15) half.hip = Math.max(half.hip, p[i]!);
      }
      assert.ok(Math.abs(top - 1) < 0.02, `${b.id} height ${top}`);
      for (const part of ['waist', 'hip'] as const) assert.ok(Math.abs(half[part] / b[part] - 1) < 0.08, `${b.id} ${part} ${half[part]} for ${b[part]}`);
    }
  });

  await check('3D: clothes cover the body on every model and layers do not cut into each other', () => {
    for (const b of BODY_MODELS) {
      const h = b.height;
      const skin = bodySurface(b);
      const worn = Object.fromEntries((['tee', 'shirt', 'trousers', 'dress', 'coat'] as const).map((s) => [s, garmentSurface(s, b)])) as Record<string, Surface>;
      const none = (name: string, n: number) => assert.equal(n, 0, `${b.id}: ${name} shows through at ${n} points`);
      none('skin under tee', pokesThrough(skin, worn.tee!, 0.5 * h, 0.8 * h, b.chest * 0.9));
      none('skin under trousers', pokesThrough(skin, worn.trousers!, 0.1 * h, 0.6 * h, b.hip * 0.9));
      none('skin under dress', pokesThrough(skin, worn.dress!, 0.32 * h, 0.74 * h, b.waist * 0.95));
      none('trousers under tee', pokesThrough(worn.trousers!, worn.tee!, 0.5 * h, 0.61 * h, b.hip * 0.9));
      none('tee under shirt', pokesThrough(worn.tee!, worn.shirt!, 0.5 * h, 0.8 * h, b.chest * 0.9));
      none('shirt under coat', pokesThrough(worn.shirt!, worn.coat!, 0.5 * h, 0.8 * h, b.chest * 0.9));
    }
  });

  await check('3D: every garment is a closed shape and small enough for a phone', () => {
    const shapes: Shape[] = ['tank', 'tee', 'shirt', 'vest', 'jacket', 'coat', 'trousers', 'shorts', 'skirt', 'dress', 'gown', 'kurta', 'kurtaSet', 'jumpsuit', 'shoes', 'hat', 'bag', 'belt', 'scarf'];
    for (const id of ['slim', 'plus']) {
      for (const shape of shapes) {
        const s = garmentSurface(shape, bodyModel(id), topEase(['jacket']));
        assert.equal(openEdges(s), 0, `${id} ${shape} has a hole`);
        assert.ok(s.position.every(Number.isFinite) && s.position.length / 3 < 25000, `${id} ${shape}: ${s.position.length / 3} points`);
      }
    }
  });
}
