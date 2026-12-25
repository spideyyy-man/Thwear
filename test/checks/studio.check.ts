import assert from 'node:assert/strict';
import { isolate } from '../../src/features/studio/cutout';
import { bodySteps, bodySurface } from '../../src/features/studio/figure';
import { bodyModel } from '../../src/features/studio/models';
import { inTurns, keep } from '../../src/features/studio/turns';
import type { Check } from './run';

const rest = async () => {};

export default async function (check: Check) {
  await check('3D build: a tap in the middle stops it, and it goes on later to the same shape', async () => {
    const b = bodyModel('average');
    const job = bodySteps(b);
    let turns = 0;
    assert.equal(await inTurns(job, () => ++turns <= 5, rest, 0), null);
    assert.equal(turns, 6);
    let pauses = 0;
    const made = await inTurns(job, () => true, async () => void pauses++, 0);
    assert.ok(pauses > 200, `${pauses} turns: a build must be cut into small pieces`);
    assert.deepEqual(made, bodySurface(b));
  });

  await check('3D build: nothing is worked out before the screen has drawn, or once it was left', async () => {
    const worked: string[] = [];
    function* job() {
      worked.push('step');
      yield;
      return 'shape';
    }
    let open = true;
    const left = inTurns(job(), () => open, rest, 10);
    assert.deepEqual(worked, []);
    open = false;
    assert.equal(await left, null);
    assert.deepEqual(worked, []);
  });

  await check('3D shapes: the ones used last are kept, the rest are let go of once', () => {
    const map = new Map<string, number>();
    const gone: number[] = [];
    const use = (key: string, value: number) => keep(map, key, value, 2, (old) => gone.push(old));
    use('slim', 1);
    use('tall', 2);
    use('slim', 1);
    use('plus', 3);
    assert.deepEqual([...map.keys()], ['slim', 'plus']);
    assert.deepEqual(gone, [2]);
  });

  await check('3D photo: the pale rim round a garment is taken off, its colour is not', () => {
    // A navy square with a two-pixel blend into white, as a resized photo has.
    const size = 512;
    const px = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 100; y < 400; y++) for (let x = 100; x < 400; x++) {
      const edge = Math.min(x - 100, 399 - x, y - 100, 399 - y);
      px.set(edge < 2 ? [140, 145, 165, 255] : [20, 30, 80, 255], (y * size + x) * 4);
    }
    const { average, box } = isolate(px, size, size);
    assert.deepEqual(average, [20, 30, 80]);
    assert.deepEqual(box, { x: 102, y: 102, width: 296, height: 296 });
    for (let i = 0; i < px.length; i += 4) if (px[i] !== 20) assert.fail(`pixel ${i / 4} is still ${px[i]}`);
  });
}
