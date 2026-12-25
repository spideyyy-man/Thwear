/**
 * The mannequin and its clothes as smooth surfaces. The body is one distance field in which the parts
 * melt into each other, so there are no seams at the neck, shoulders, wrists or ankles. A garment is
 * the same field pushed outwards, which is why it cannot cut into the body. Pure maths, no three.js.
 */
import type { BodyModel, Shape } from './models';

/** Roughly metres to a surface; negative inside. */
type Field = (x: number, y: number, z: number) => number;
type Point = [number, number, number];
type Box = [min: Point, max: Point];

export interface Surface {
  position: Float32Array;
  normal: Float32Array;
  /** Grey per vertex: folds and hollows are darker, as under soft light. */
  color: Float32Array;
  /** The photo laid flat over the front, as if projected from the viewer. */
  uv: Float32Array;
  index: Uint32Array;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Math.hypot is many times slower, and this runs for every grid point. */
const len = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
const step = (from: number, to: number, v: number) => {
  const t = clamp((v - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};
/** The nearer of two surfaces, melted together over a distance `k`. */
const join = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};
/** Keep `a` only where `limit` is negative; the edge is slightly rounded like a hem. */
const trim = (a: number, limit: number) => -join(-a, -limit, 0.008);

/** A smooth curve through points, looked up from a table because it is read millions of times. */
function curve(points: [number, number][]): (at: number) => number {
  const n = 256;
  const first = points[0]![0];
  const span = points[points.length - 1]![0] - first;
  const slope = points.map((_, i) => {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(points.length - 1, i + 1)]!;
    return (b[1] - a[1]) / (b[0] - a[0]);
  });
  const table = new Float32Array(n + 2);
  for (let i = 0, s = 0; i <= n; i++) {
    const x = first + (span * i) / n;
    while (s < points.length - 2 && x > points[s + 1]![0]) s++;
    const [x0, y0] = points[s]!;
    const [x1, y1] = points[s + 1]!;
    const w = x1 - x0;
    const t = (x - x0) / w;
    table[i] = y0 * (1 + 2 * t) * (1 - t) ** 2 + slope[s]! * w * t * (1 - t) ** 2 + y1 * t * t * (3 - 2 * t) + slope[s + 1]! * w * t * t * (t - 1);
  }
  table[n + 1] = table[n]!;
  return (at) => {
    const i = clamp(((at - first) / span) * n, 0, n);
    const low = Math.floor(i);
    return table[low]! + (table[low + 1]! - table[low]!) * (i - low);
  };
}

function ellipse(x: number, z: number, rx: number, rz: number) {
  const q = len(x / rx, z / rz);
  const g = len(x / (rx * rx), z / (rz * rz));
  return g < 1e-6 ? -Math.min(rx, rz) : (q * (q - 1)) / g;
}
function ellipsoid(x: number, y: number, z: number, rx: number, ry: number, rz: number) {
  const q = len(x / rx, y / ry, z / rz);
  const g = len(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return g < 1e-6 ? -Math.min(rx, ry, rz) : (q * (q - 1)) / g;
}
/** A straight rod that tapers from `ra` to `rb`. */
function rod([ax, ay, az]: Point, [bx, by, bz]: Point, ra: number, rb: number): Field {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const square = dx * dx + dy * dy + dz * dz;
  return (px, py, pz) => {
    const x = px - ax, y = py - ay, z = pz - az;
    const t = clamp((x * dx + y * dy + z * dz) / square, 0, 1);
    return len(x - dx * t, y - dy * t, z - dz * t) - (ra + (rb - ra) * t);
  };
}
/** An arm or leg: `at` runs from 0 to 1 along it, `gap` is the distance to a surface at least `least` thick. */
function limb([x0, y0, z0]: Point, [x1, y1]: Point, radius: (t: number) => number, bend: (t: number) => number) {
  const dx = x1 - x0, dy = y1 - y0;
  const square = dx * dx + dy * dy;
  const at = (x: number, y: number) => ((x - x0) * dx + (y - y0) * dy) / square;
  const gap = (x: number, y: number, z: number, least: number) => {
    const t = clamp(at(x, y), 0, 1);
    return len(x - x0 - dx * t, y - y0 - dy * t, z - z0 - bend(t)) - Math.max(radius(t), least);
  };
  return { at, gap };
}

/** How a garment hangs. Every value only ever adds room round the body. */
interface Cut {
  /** 0 follows the waist, 1 hangs straight down from the chest. */
  hang?: number;
  /** Extra width at floor level. */
  flare?: number;
}

/** How far the thighs melt into the hips, for the body and for anything worn over them. */
const HIP_BLEND = 0.045;

function anatomy(b: BodyModel) {
  const h = b.height;
  const upperArm = 0.036 + b.chest * 0.08;
  const wristX = Math.max(b.shoulder + 0.1, b.hip + 0.135);
  const armTop: Point = [b.shoulder - upperArm * 0.7, h * 0.783, -0.008];
  const wrist: Point = [wristX, h * 0.482, -0.008];
  const legTop: Point = [Math.min(b.hip * 0.48, b.hip * 0.98 - b.thigh), h * 0.505, -0.004];
  const ankle: Point = [b.hip * 0.5, h * 0.045, -0.004];
  const neckR = 0.032 + b.chest * 0.13;

  const width = curve([
    [0.43, b.hip * 0.6], [0.47, b.hip * 0.86], [0.52, b.hip], [0.565, b.hip * 0.6 + b.waist * 0.4], [0.62, b.waist], [0.67, b.waist * 0.45 + b.chest * 0.55],
    [0.72, b.chest], [0.765, b.chest * 1.02], [0.797, b.shoulder * 0.86], [0.82, b.shoulder * 0.58], [0.84, neckR * 1.32], [0.855, neckR], [0.9, neckR * 0.94],
  ]);
  const depth = curve([
    [0.43, b.hip * 0.26], [0.475, b.hip * 0.56], [0.52, b.hip * 0.67], [0.62, b.waist * 0.76], [0.72, b.chest * 0.72], [0.77, b.chest * 0.64],
    [0.812, neckR * 1.32], [0.855, neckR * 0.98], [0.9, neckR * 0.94],
  ]);
  // Seat back, chest forward, neck leaning forward to the head: what makes the side view read as a person.
  const middle = curve([[0.43, -0.006], [0.52, -0.016], [0.62, 0.002], [0.72, 0.004], [0.8, -0.014], [0.86, -0.006], [0.9, 0.004]]);
  const armR = curve([[0, upperArm * 1.02], [0.2, upperArm], [0.46, upperArm * 0.78], [0.6, upperArm * 0.8], [1, upperArm * 0.54]]);
  const armBend = curve([[0, 0], [0.45, -0.012], [1, 0.032]]);
  const legR = curve([
    [0, b.thigh * 0.97], [0.12, b.thigh], [0.5, 0.02 + b.thigh * 0.41], [0.68, 0.021 + b.thigh * 0.43], [0.9, 0.009 + b.thigh * 0.28], [1, 0.01 + b.thigh * 0.25],
  ]);
  const legBend = curve([[0, 0], [0.3, 0.008], [0.5, 0.004], [0.7, -0.014], [1, -0.008]]);
  // Fuller chest on the bodies whose hips are wide for their shoulders.
  const bust = clamp((b.hip / b.shoulder - 0.8) * 0.16, 0, 0.034);

  const torso = (x: number, y: number, z: number, c?: Cut) => {
    const f = y / h;
    let w = width(f);
    let d = depth(f);
    const mid = middle(f);
    if (c?.hang && f < 0.74) {
      const k = c.hang * step(0.74, 0.7, f);
      w += Math.max(0, b.chest * 0.98 - w) * k;
      d += Math.max(0, b.chest * 0.72 + bust * 0.6 - d) * k;
    }
    if (c?.flare && f < 0.52) {
      const fall = (0.52 - f) / 0.52;
      // Soft folds that deepen towards the hem.
      // The cosine of twelve times the angle round the body, without the slow trigonometry.
      const r2 = x * x + z * z;
      const c2 = r2 ? (x * x - z * z) / r2 : 1, c4 = 2 * c2 * c2 - 1;
      const fold = c4 * (4 * c4 * c4 - 3);
      const add = b.hip + c.flare * fall + 0.03 * fall * fall * fold * Math.min(1, c.flare * 8);
      d = Math.max(d, add * 0.67);
      w = Math.max(w, add);
    }
    let out = ellipse(x, z - mid, w, d);
    if (bust > 0.004 && f > 0.6 && f < 0.82) {
      out = join(out, ellipsoid(Math.abs(x) - b.chest * 0.44, y - h * 0.722, z - mid - b.chest * 0.42, b.chest * 0.42, h * 0.037, b.chest * 0.26 + bust), 0.05);
    }
    return out;
  };
  const oneArm = limb(armTop, wrist, armR, armBend);
  const oneLeg = limb(legTop, ankle, legR, legBend);
  const armAt = (x: number, y: number) => oneArm.at(Math.abs(x), y);
  const legAt = (x: number, y: number) => oneLeg.at(Math.abs(x), y);
  const arm = (x: number, y: number, z: number, loose = false) => oneArm.gap(Math.abs(x), y, z, loose ? upperArm * 0.64 : 0);
  const leg = (x: number, y: number, z: number, loose = false) => {
    const least = loose ? b.thigh * 0.74 : 0;
    const near = oneLeg.gap(Math.abs(x), y, z, least);
    return Math.abs(x) > 0.05 ? near : join(near, oneLeg.gap(-Math.abs(x), y, z, least), 0.02);
  };
  /** Arms melt into the shoulder but only touch the side of the chest. */
  const shoulderBlend = (y: number) => 0.004 + 0.056 * step(0.7 * h, 0.79 * h, y);

  const skull: Field = (x, y, z) =>
    join(
      ellipsoid(x, y - h * 0.94, z - 0.004, h * 0.0445, h * 0.059, h * 0.0535),
      ellipsoid(x, y - h * 0.903, z - 0.026, h * 0.033, h * 0.033, h * 0.037),
      0.035,
    );

  // Hand space: u runs down from the wrist, v across the palm towards the thumb, w towards the thigh.
  const s = h / 1.72;
  const armLength = len(wrist[0]! - armTop[0]!, wrist[1]! - armTop[1]!);
  const ux = (wrist[0]! - armTop[0]!) / armLength;
  const uy = (wrist[1]! - armTop[1]!) / armLength;
  const fingers = ([[0.027, 0.158, 0.0082], [0.0095, 0.172, 0.0086], [-0.008, 0.164, 0.0082], [-0.0245, 0.142, 0.0074]] as const).map(
    ([v, end, r]) => {
      const bend: Point = [(0.075 + (end - 0.075) * 0.55) * s, v * s, 0.004 * s];
      return [rod([0.075 * s, v * 0.86 * s, 0], bend, r * s * 1.08, r * s), rod(bend, [end * s, v * 0.95 * s, 0.017 * s], r * s, r * s * 0.82)] as const;
    },
  );
  const thumb: Point = [0.062 * s, 0.05 * s, 0.012 * s];
  const heel = rod([-0.08, -0.012, 0], [0.015 * s, 0, 0], armR(0.86), armR(1) * 0.86);
  const thumbRoot = rod([0.022 * s, 0.022 * s, 0.002], thumb, 0.0135 * s, 0.0105 * s);
  const thumbTip = rod(thumb, [0.092 * s, 0.056 * s, 0.017 * s], 0.0105 * s, 0.0085 * s);
  const hand: Field = (x, y, z) => {
    const px = Math.abs(x) - wrist[0]!, py = y - wrist[1]!;
    const u = px * ux + py * uy;
    const w = px * uy - py * ux;
    const v = z - wrist[2]! - armBend(1);
    let d = ellipsoid(u - 0.05 * s, v, w, 0.052 * s, 0.038 * s, 0.0155 * s);
    d = join(d, heel(u, v, w), 0.03);
    d = join(d, thumbRoot(u, v, w), 0.014);
    d = join(d, thumbTip(u, v, w), 0.004);
    // The fingers start this far down, so above that they are too far off to change anything.
    if (0.062 * s - u > d + 0.012) return d;
    let four = 1;
    for (const [root, tip] of fingers) four = join(four, Math.min(root(u, v, w), tip(u, v, w)), 0.003);
    return join(d, four, 0.012);
  };
  /** Room above the wrist where the finer hand mesh takes over from the arm. */
  const handBox: Box = [[wrist[0]! - 0.04, wrist[1]! - 0.19 * s, -0.06], [wrist[0]! + 0.08, wrist[1]! + 0.035, 0.115]];

  const toesOut = 0.16; // radians
  const cos = Math.cos(toesOut), sin = Math.sin(toesOut);
  const sole = rod([0, 0.036 * s, -0.022 * s], [0.002, 0.026 * s, 0.09 * s], 0.033 * s, 0.03 * s);
  const instep = rod([0, 0.082 * s, 0.002], [0, 0.038 * s, 0.085 * s], legR(1) * 0.92, 0.024 * s);
  const foot: Field = (x, y, z) => {
    const px = Math.abs(x) - ankle[0]!, pz = z - ankle[2]! + 0.008;
    const a = px * cos - pz * sin;
    const c = px * sin + pz * cos;
    let d = sole(a, y, c);
    d = join(d, ellipsoid(a - 0.002, y - 0.02 * s, c - 0.118 * s, 0.045 * s, 0.026 * s, 0.062 * s), 0.03);
    d = join(d, instep(a, y, c), 0.03);
    return trim(join(d, leg(x, y, z), 0.035), -y);
  };
  const footBox = (top: number, pad: number): Box => [
    [Math.max(0.002, ankle[0]! - 0.057 - pad), -0.022, -0.085 - pad],
    [ankle[0]! + 0.103 + pad, top, 0.19 * s + pad],
  ];

  /** Everything except hands and feet, which are drawn finer. */
  const body: Field = (x, y, z) => {
    let d = y < h * 0.4 ? 1 : trim(trim(torso(x, y, z), h * 0.435 - y), y - h * 0.905);
    if (y < h * 0.62) d = join(d, leg(x, y, z), HIP_BLEND);
    if (y > h * 0.4 && y < h * 0.9) d = join(d, arm(x, y, z), shoulderBlend(y));
    if (y > h * 0.8) d = join(d, skull(x, y, z), 0.03);
    return d;
  };
  return { h, s, torso, arm, armAt, leg, legAt, hand, foot, body, handBox, footBox, shoulderBlend, wrist, armTop, neckR };
}
type Anatomy = ReturnType<typeof anatomy>;

/**
 * Turn the zero level of a field into triangles (surface nets), then move every vertex onto the exact
 * surface, so a coarse and cheap grid still looks smooth. With `mirror` only the right half is worked
 * out and then copied to the left. It pauses often, so a caller can let the screen draw in between.
 */
function* surface(field: Field, [from, max]: Box, cell: number, mirror = true): Steps {
  const position: number[] = [], normal: number[] = [], color: number[] = [], index: number[] = [];
  // Half a cell past the middle, so one column of vertices sits exactly on it and the halves meet.
  const middle = mirror && from[0] < 0;
  const min = [middle ? -cell / 2 : from[0], from[1], from[2]] as const;
  const [nx, ny, nz] = [0, 1, 2].map((i) => Math.ceil((max[i]! - min[i]!) / cell) + 1) as [number, number, number];
  const value = new Float32Array(nx * ny * nz).fill(1);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const sample = (i: number, j: number, k: number) => field(min[0] + i * cell, min[1] + j * cell, min[2] + k * cell);
  // Most of the box is far from the surface: one sample settles a whole block there, then a smaller one.
  const fill = (i0: number, j0: number, k0: number, size: number) => {
    const half = size / 2;
    const centre = sample(i0 + half, j0 + half, k0 + half);
    const far = Math.abs(centre) > cell * (size === 4 ? 5.2 : 3.8);
    const step = far || size === 2 ? 1 : half;
    for (let k = k0; k < Math.min(nz, k0 + size); k += step) for (let j = j0; j < Math.min(ny, j0 + size); j += step) for (let i = i0; i < Math.min(nx, i0 + size); i += step) {
      if (step > 1) fill(i, j, k, half);
      else value[at(i, j, k)] = far || (i > i0 && j > j0 && k > k0) ? centre : sample(i, j, k);
    }
  };
  for (let k = 0; k < nz; k += 4) for (let j = 0; j < ny; j += 4) {
    for (let i = 0; i < nx; i += 4) fill(i, j, k, 4);
    yield;
  }

  const vertex = new Int32Array(nx * ny * nz).fill(-1);
  const e = cell * 0.3;
  const corner = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
  const place = (i: number, j: number, k: number) => {
    const home = at(i, j, k);
    let mask = 0;
    for (let c = 0; c < 8; c++) if (value[home + corner[c]!]! < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) return;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let c = 0; c < 8; c++) for (let bit = 1; bit < 8; bit *= 2) {
      if (c & bit || !(mask & (1 << c)) === !(mask & (1 << (c | bit)))) continue;
      const a = value[home + corner[c]!]!;
      const t = a / (a - value[home + corner[c | bit]!]!);
      sx += (c & 1) + (bit === 1 ? t : 0);
      sy += ((c >> 1) & 1) + (bit === 2 ? t : 0);
      sz += (c >> 2) + (bit === 4 ? t : 0);
      n++;
    }
    let x = min[0] + (i + sx / n) * cell, y = min[1] + (j + sy / n) * cell, z = min[2] + (k + sz / n) * cell;
    let gx = 0, gy = 1, gz = 0;
    for (let pass = 0; pass < 2; pass++) {
      // Four samples give both the slope and the distance.
      const p = field(x + e, y - e, z - e), q = field(x - e, y - e, z + e), r = field(x - e, y + e, z - e), s = field(x + e, y + e, z + e);
      gx = p - q - r + s;
      gy = -p - q + r + s;
      gz = -p + q - r + s;
      const slope = len(gx, gy, gz) || 1;
      gx /= slope;
      gy /= slope;
      gz /= slope;
      const move = clamp((p + q + r + s) / 4 / (slope / (4 * e)), -cell * 0.6, cell * 0.6);
      x -= gx * move;
      y -= gy * move;
      z -= gz * move;
      // Already on the surface: a second look would find the same place and slope.
      if (Math.abs(move) < cell * 0.05) break;
    }
    if (middle && i === 0) x = gx = 0;
    vertex[home] = position.length / 3;
    position.push(x, y, z);
    normal.push(gx, gy, gz);
    const open = clamp(field(x + gx * 0.05, y + gy * 0.05, z + gz * 0.05) / 0.05, 0, 1);
    const shade = 0.6 + 0.4 * open;
    color.push(shade, shade, shade);
  };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) place(i, j, k);
    yield;
  }
  // One square across every grid edge that crosses the surface.
  const steps = [1, nx, nx * ny];
  for (let k = 1; k < nz - 1; k++) {
    yield;
    for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const home = at(i, j, k);
      const inside = value[home]! < 0;
      for (let axis = 0; axis < 3; axis++) {
        if (inside === value[home + steps[axis]!]! < 0) continue;
        const u = steps[(axis + 1) % 3]!, v = steps[(axis + 2) % 3]!;
        const a = vertex[home - u - v]!, b = vertex[home - v]!, c = vertex[home]!, d = vertex[home - u]!;
        if (inside) index.push(a, b, c, a, c, d);
        else index.push(a, c, b, a, d, c);
      }
    }
  }
  // The left half is the right one reflected, with its triangles turned the other way.
  const count = position.length / 3, sides = mirror ? 2 : 1;
  const both = (half: number[], reflected = true) => {
    const all = new Float32Array(half.length * sides);
    all.set(half);
    if (mirror) for (let i = 0; i < half.length; i++) all[half.length + i] = reflected && i % 3 === 0 ? -half[i]! : half[i]!;
    return all;
  };
  const triangles = new Uint32Array(index.length * sides);
  triangles.set(index);
  if (mirror) for (let i = 0; i < index.length; i += 3) triangles.set([index[i]! + count, index[i + 2]! + count, index[i + 1]! + count], index.length + i);
  yield;
  const points = both(position);
  yield;
  const uv = new Float32Array(count * sides * 2);
  let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    left = Math.min(left, points[i]!);
    right = Math.max(right, points[i]!);
    low = Math.min(low, points[i + 1]!);
    high = Math.max(high, points[i + 1]!);
  }
  for (let i = 0; i < uv.length / 2; i++) {
    uv[i * 2] = (points[i * 3]! - left) / (right - left);
    uv[i * 2 + 1] = (points[i * 3 + 1]! - low) / (high - low);
  }
  yield;
  return { position: points, normal: both(normal), color: both(color, false), uv, index: triangles };
}

/** A mesh being built: `next()` does a little work, and the last one returns the mesh. */
export type Steps = Generator<undefined, Surface, void>;
function finish(steps: Steps): Surface {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

const CELL = 0.014;
const FINE = 0.0062;

/** The bare mannequin as one mesh. */
export const bodySurface = (b: BodyModel) => finish(bodySteps(b));
export function* bodySteps(b: BodyModel): Steps {
  const a = anatomy(b);
  const reach = a.wrist[0]! + 0.07;
  // Hands and feet are finer, and end inside the arms and legs.
  const parts = [
    yield* surface(a.body, [[-reach, a.h * 0.03, -0.2], [reach, a.h * 1.02, 0.24]], CELL),
    yield* surface(a.hand, a.handBox, FINE),
    yield* surface(a.foot, a.footBox(a.h * 0.07, 0), FINE * 1.3),
  ];
  const all = (key: 'position' | 'normal' | 'color' | 'uv') => {
    const out = new Float32Array(parts.reduce((n, p) => n + p[key].length, 0));
    parts.reduce((at, p) => (out.set(p[key], at), at + p[key].length), 0);
    return out;
  };
  yield;
  const index = new Uint32Array(parts.reduce((n, p) => n + p.index.length, 0));
  let at = 0, first = 0;
  for (const p of parts) {
    for (const i of p.index) index[at++] = i + first;
    first += p.position.length / 3;
    yield;
  }
  return { position: all('position'), normal: all('normal'), color: all('color'), uv: all('uv'), index };
}

interface Pattern {
  /** Hem and neckline, as fractions of the body height. */
  from: number;
  to: number;
  /** How far the front of the neckline dips, same units. */
  dip: number;
  /** Part of the arm or leg that is covered, 0 to 1. */
  sleeves?: number;
  legs?: number;
  hang?: number;
  flare?: number;
}

const PATTERNS: Partial<Record<Shape, Pattern>> = {
  tank: { from: 0.49, to: 0.83, dip: 0.075, hang: 0.55, flare: 0.02 },
  tee: { from: 0.485, to: 0.848, dip: 0.024, sleeves: 0.36, hang: 0.85, flare: 0.02 },
  shirt: { from: 0.475, to: 0.862, dip: 0.018, sleeves: 0.96, hang: 0.85, flare: 0.02 },
  vest: { from: 0.49, to: 0.838, dip: 0.07, hang: 0.9, flare: 0.02 },
  jacket: { from: 0.47, to: 0.858, dip: 0.03, sleeves: 0.98, hang: 1, flare: 0.03 },
  coat: { from: 0.3, to: 0.866, dip: 0.03, sleeves: 0.98, hang: 1, flare: 0.14 },
  trousers: { from: 0.435, to: 0.62, dip: 0, legs: 0.975 },
  shorts: { from: 0.435, to: 0.62, dip: 0, legs: 0.42 },
  skirt: { from: 0.3, to: 0.63, dip: 0, flare: 0.16 },
  dress: { from: 0.3, to: 0.83, dip: 0.06, hang: 0.15, flare: 0.13 },
  gown: { from: 0.03, to: 0.845, dip: 0.04, sleeves: 0.3, flare: 0.2 },
  kurta: { from: 0.3, to: 0.855, dip: 0.022, sleeves: 0.95, hang: 0.8, flare: 0.07 },
  kurtaSet: { from: 0.3, to: 0.855, dip: 0.022, sleeves: 0.95, legs: 0.975, hang: 0.8, flare: 0.07 },
  jumpsuit: { from: 0.435, to: 0.83, dip: 0.055, legs: 0.975, hang: 0.4 },
};
const LAYER: Partial<Record<Shape, number>> = { trousers: 1, shorts: 1, skirt: 1, tank: 2, tee: 3, dress: 3, gown: 3, jumpsuit: 2, kurtaSet: 3, kurta: 3, shirt: 4, vest: 5, jacket: 6, coat: 7 };

function cloth(a: Anatomy, p: Pattern, ease: number): Field {
  const { h } = a;
  const cut: Cut = { hang: p.hang, flare: p.flare };
  const waistband = p.legs && !p.flare;
  const upper: Field = (x, y, z) => {
    if (y < p.from * h - 0.1) return p.from * h - y;
    let d = a.torso(x, y, z, cut) - ease;
    // The same hips and thighs as trousers have, so those never show through a longer top.
    if (!waistband && y < 0.6 * h && y > 0.3 * h) d = join(d, a.leg(x, y, z, true) - ease, HIP_BLEND);
    const armhole = a.armTop[0]! - 0.012;
    if (p.sleeves) {
      const sleeve = a.arm(x, y, z, p.sleeves > 0.5) - ease;
      d = join(d, trim(sleeve, (a.armAt(x, y) - p.sleeves) * h * 0.33), a.shoulderBlend(y));
    } else if (p.to > 0.8) {
      d = trim(d, Math.abs(x) - armhole - Math.max(0, 0.765 * h - y) * 1.6);
    }
    // The neckline dips in front of the throat and stays high on the shoulders.
    const open = 1 - step(a.neckR * 0.5, a.neckR * (p.sleeves ? 1.7 : 2.1), Math.abs(x));
    const neckline = p.to * h - p.dip * h * open * (0.35 + 0.65 * step(-0.03, 0.05, z));
    return trim(trim(d, y - neckline), p.from * h - y);
  };
  if (!p.legs) return upper;
  const end = p.legs;
  return (x, y, z) => {
    if (y > 0.64 * h) return upper(x, y, z);
    const lower = trim(a.leg(x, y, z, true) - ease, (a.legAt(x, y) - end) * h * 0.46);
    // A long top hangs over the legs; a waistband grows into them.
    return waistband ? join(upper(x, y, z), lower, HIP_BLEND) : Math.min(upper(x, y, z), lower);
  };
}

const easeOf = (shape: Shape) => 0.008 + (LAYER[shape] ?? 0) * 0.0036;
/** How far the outermost top stands off the chest: a belt or scarf has to go round it. */
export const topEase = (shapes: Shape[]) => Math.max(0, ...shapes.filter((s) => (PATTERNS[s]?.to ?? 0) > 0.8).map(easeOf));

/** One garment. `over` is the `topEase` of everything worn. */
export const garmentSurface = (shape: Shape, b: BodyModel, over = 0) => finish(garmentSteps(shape, b, over));
export function* garmentSteps(shape: Shape, b: BodyModel, over = 0): Steps {
  const a = anatomy(b);
  const { h, s } = a;
  const pattern = PATTERNS[shape];
  if (pattern) {
    const ease = easeOf(shape);
    const side = Math.max(pattern.sleeves ? a.armTop[0]! + (a.wrist[0]! - a.armTop[0]!) * pattern.sleeves + 0.075 : b.shoulder, b.hip + (pattern.flare ?? 0) + 0.05) + ease + 0.03;
    const deep = (b.hip + (pattern.flare ?? 0) + 0.05) * 0.67 + ease + 0.06;
    const low = pattern.legs ? h * (0.505 - 0.46 * pattern.legs) : h * pattern.from;
    const box: Box = [[-side, low - 0.035, -deep], [side, h * pattern.to + 0.035, deep]];
    return yield* surface(cloth(a, pattern, ease), box, CELL);
  }
  const clear = Math.max(over, 0.011) + 0.006;
  const hung: Cut = { hang: over ? 1 : 0 };
  switch (shape) {
    case 'shoes': {
      return yield* surface((x, y, z) => trim(trim(a.foot(x, Math.max(y, 0.008), z) - 0.011, y - 0.082 * s), -y - 0.004), a.footBox(0.115 * s, 0.03), FINE * 1.3);
    }
    case 'hat': {
      const brim = h * 0.952;
      return yield* surface(
        (x, y, z) => {
          const crown = trim(ellipsoid(x, y - brim, z + 0.002, h * 0.0435 + 0.016, h * 0.066, h * 0.053 + 0.016), brim - 0.006 - y);
          const rim = trim(ellipse(x, z - 0.012, h * 0.0435 + 0.05, h * 0.053 + 0.062), Math.abs(y - brim - (x * x) * 1.1) - 0.0045);
          return join(crown, rim, 0.012);
        },
        [[-0.16, brim - 0.03, -0.19], [0.16, h * 1.035, 0.22]],
        0.0085,
      );
    }
    case 'bag': {
      const x0 = a.wrist[0]! + 0.045, top = a.wrist[1]! - 0.215 * s, z0 = a.wrist[2]! + 0.032;
      return yield* surface(
        (x, y, z) => {
          const px = x - x0, py = y - top + 0.1, pz = z - z0;
          // Slightly wider at the bottom, with soft corners.
          const qx = Math.max(Math.abs(px) - (0.105 - py * 0.12), 0), qy = Math.max(Math.abs(py) - 0.075, 0), qz = Math.max(Math.abs(pz) - (0.03 - py * 0.12), 0);
          const box = len(qx, qy, qz) - 0.022;
          const loop = len(len(px / 0.8, Math.max(y - top + 0.012, 0)) - 0.078, pz) - 0.0065;
          return join(box, y > top - 0.02 ? loop : 1, 0.01);
        },
        [[x0 - 0.17, top - 0.22, z0 - 0.09], [x0 + 0.17, top + 0.11, z0 + 0.09]],
        0.008,
        false,
      );
    }
    case 'belt': {
      const reach = Math.max(b.hip, b.chest) + clear + 0.04;
      return yield* surface(
        (x, y, z) => trim(a.torso(x, y, z, hung) - clear, Math.abs(y - h * 0.608) - 0.019),
        [[-reach, h * 0.608 - 0.05, -reach], [reach, h * 0.608 + 0.05, reach]],
        0.0085,
      );
    }
    default: {
      // Scarf: a soft roll round the neck with two ends down the chest.
      const reach = b.chest + clear + 0.06;
      return yield* surface(
        (x, y, z) => {
          const ring = len(len(x, (z + 0.004) * 1.02) - a.neckR - 0.024, (y - h * 0.848 + (z + 0.004) * 0.28) * 0.72) - 0.028;
          const side = x > 0 ? 0.062 : -0.05;
          const end = trim(a.torso(x, y, z, hung) - clear - 0.004 - 0.003 * Math.cos((x - side) * 190), Math.abs(x - side) - 0.036);
          const ends = trim(trim(end, y - h * 0.84), h * (x > 0 ? 0.6 : 0.64) - y);
          return join(ring, z > 0 ? ends : 1, 0.02);
        },
        [[-reach, h * 0.58, -0.17], [reach, h * 0.89, reach]],
        0.0095,
        false,
      );
    }
  }
}
