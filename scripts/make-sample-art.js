// Draws the pictures for the sample wardrobe. Run: node scripts/make-sample-art.js [name ...]
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const W = 400, H = 533; // the 3:4 frame garments are shown in
// Tinted so white clothes stand out, and far enough from white (over 42) for the 3D view's cut-out to tell them apart.
const BACKGROUND = [226, 221, 240];
const SHADE = [24, 18, 48];
const WHITE = [255, 255, 255];

// ---- Shapes. Outlines are written as SVG paths; most are the right half and get mirrored.
/** A path with absolute M L Q C commands, as points. */
function trace(d) {
  const points = [];
  const tokens = d.match(/[MLQC]|-?[\d.]+/g);
  let command = 'M';
  for (let i = 0; i < tokens.length; ) {
    if (/[MLQC]/.test(tokens[i])) command = tokens[i++];
    const count = { M: 2, L: 2, Q: 4, C: 6 }[command];
    const n = tokens.slice(i, i + count).map(Number);
    i += count;
    if (count === 2) { points.push(n); continue; }
    const from = points[points.length - 1];
    const all = [from, ...n.flatMap((v, k) => (k % 2 ? [] : [[v, n[k + 1]]]))];
    for (let s = 1; s <= 24; s++) {
      let level = all;
      while (level.length > 1) level = level.slice(1).map((p, k) => [level[k][0] + (p[0] - level[k][0]) * (s / 24), level[k][1] + (p[1] - level[k][1]) * (s / 24)]);
      points.push(level[0]);
    }
  }
  return points;
}
const flip = (points) => points.map(([x, y]) => [W - x, y]);
/** A right half from top centre to bottom centre, closed by its mirror image. */
const both = (d) => { const right = trace(d); return [...right, ...flip(right).reverse()]; };
const move = (points, dx, dy, k = 1) => points.map(([x, y]) => [x * k + dx, y * k + dy]);

// ---- Masks: how much of each pixel a shape covers, 0 to 1.
const mask = () => new Float32Array(W * H);
function filled(points) {
  const m = mask();
  for (let y = 0; y < H; y++) {
    for (let sub = 0; sub < 5; sub++) {
      const sy = y + (sub + 0.5) / 5;
      const hits = [];
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, yi] = points[i], [xj, yj] = points[j];
        if (yi > sy !== yj > sy) hits.push(((xj - xi) * (sy - yi)) / (yj - yi) + xi);
      }
      hits.sort((a, b) => a - b);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        const a = Math.max(0, hits[k]), b = Math.min(W, hits[k + 1]);
        for (let x = Math.floor(a); x < b; x++) m[y * W + x] += Math.max(0, Math.min(b, x + 1) - Math.max(a, x)) / 5;
      }
    }
  }
  return m;
}
function stroked(points, width, { closed = false, dash = null } = {}) {
  const m = mask(), r = width / 2;
  const list = closed ? [...points, points[0]] : points;
  let along = 0;
  for (let i = 1; i < list.length; i++) {
    const [ax, ay] = list[i - 1], [bx, by] = list[i];
    const length = Math.hypot(bx - ax, by - ay);
    if (!length) continue;
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r - 1)); y <= Math.min(H - 1, Math.max(ay, by) + r + 1); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1)); x <= Math.min(W - 1, Math.max(ax, bx) + r + 1); x++) {
        const at = Math.max(0, Math.min(1, ((x + 0.5 - ax) * (bx - ax) + (y + 0.5 - ay) * (by - ay)) / length ** 2));
        if (dash && (along + at * length) % (dash[0] + dash[1]) > dash[0]) continue;
        const away = Math.hypot(x + 0.5 - ax - at * (bx - ax), y + 0.5 - ay - at * (by - ay));
        m[y * W + x] = Math.max(m[y * W + x], Math.min(1, Math.max(0, r + 0.5 - away)));
      }
    }
    along += length;
  }
  return m;
}
/** Three box blurs, which is close to a Gaussian. */
function blurred(source, r) {
  let m = source;
  const size = 2 * r + 1;
  for (let pass = 0; pass < 6; pass++) {
    const out = mask();
    const [lines, length, step, stride] = pass % 2 ? [W, H, W, 1] : [H, W, 1, W];
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      const get = (i) => (i < 0 || i >= length ? 0 : m[l * stride + i * step]);
      for (let i = -r; i < r; i++) sum += get(i);
      for (let i = 0; i < length; i++) {
        sum += get(i + r);
        out[l * stride + i * step] = sum / size;
        sum -= get(i - r);
      }
    }
    m = out;
  }
  return m;
}
const at = (m, x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : m[y * W + x]);
const shifted = (m, dx, dy) => m.map((_, i) => at(m, (i % W) - dx, Math.floor(i / W) - dy));
const times = (a, b) => a.map((v, i) => v * b[i]);

const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const darker = (c, k) => mix(c, SHADE, k);
const lighter = (c, k) => mix(c, WHITE, k);

// ---- The canvas, and how cloth is painted on it.
let image, garment;
function paint(m, color, alpha = 1) {
  for (let i = 0; i < m.length; i++) {
    const a = Math.min(1, m[i] * alpha);
    if (a > 0) for (let c = 0; c < 3; c++) image[i * 3 + c] += (color[c] - image[i * 3 + c]) * a;
  }
}
/** One piece of cloth: a soft shadow on what lies under it, rounded shading lit from the upper left, a fine edge. */
function cloth(points, color, { round = 13, lift = 0.3 } = {}) {
  const m = filled(points);
  paint(times(blurred(shifted(m, 1, 4), 4), garment), SHADE, lift);
  paint(m, color);
  const soft = blurred(m, round);
  paint(m.map((v, i) => v * (1 - soft[i])), darker(color, 0.55), 0.42);
  const slope = m.map((v, i) => v * (at(soft, (i % W) + 6, Math.floor(i / W) + 6) - at(soft, (i % W) - 6, Math.floor(i / W) - 6)));
  paint(slope.map((v) => Math.max(0, v)), WHITE, 0.55);
  paint(slope.map((v) => Math.max(0, -v)), darker(color, 0.7), 0.6);
  paint(stroked(points, 2, { closed: true }), darker(color, 0.52), 0.95);
  garment = garment.map((v, i) => Math.max(v, m[i]));
  return m;
}
const line = (on, points, color, width = 1.6, alpha = 0.8, dash = null) => paint(times(stroked(points, width, { dash }), on), color, alpha);
const stitch = (on, points, color, alpha = 0.75) => line(on, points, color, 1.5, alpha, [5, 3]);
/** A crease: a soft dark valley with a lit ridge beside it. */
function fold(on, d, color, width = 7, alpha = 0.3) {
  for (const points of [trace(d), flip(trace(d))]) {
    const valley = blurred(stroked(points, width), 5);
    paint(times(valley, on), darker(color, 0.75), alpha);
    paint(times(shifted(valley, -width - 1, -1), on), WHITE, alpha * 0.4);
  }
}
const twice = (d, draw) => { draw(trace(d)); draw(flip(trace(d))); };
/** Fine vertical ribs, for cuffs and waistbands. */
function ribs(on, color, x0, x1, y0, y1, lean = 0) {
  for (let x = x0; x <= x1; x += 6) line(on, [[x, y0], [x + lean, y1]], darker(color, 0.5), 1.4, 0.35);
}
function button(x, y, color, r = 4.5) {
  const dot = [[x, y], [x + 0.01, y]];
  paint(stroked([[x + 0.5, y + 1.5], [x + 0.6, y + 1.5]], r * 2 + 2), SHADE, 0.3);
  paint(stroked(dot, r * 2), color);
  paint(stroked([[x - 1.5, y], [x - 1.49, y]], 1.4), darker(color, 0.6));
  paint(stroked([[x + 1.5, y], [x + 1.51, y]], 1.4), darker(color, 0.6));
}

// ---- Garments
const SHORT_SLEEVE = 'M262 104 L286 94 C318 104 342 136 368 190 Q371 198 363 202 L322 222 Q313 226 309 217 L286 176 Z';
const LONG_SLEEVE = 'M262 104 L286 94 C314 102 328 128 336 172 L366 372 Q367 381 358 383 L330 388 Q321 389 319 380 L288 214 Z';
const TORSO = 'M200 118 C224 118 240 104 246 80 L286 94 C280 130 286 170 294 206 C296 290 297 380 300 440 Q300 452 288 453 C258 457 228 458 200 458';

function neckBack(color, d = 'M200 76 C218 76 236 76 246 80 C242 106 224 122 200 122') {
  const m = cloth(both(d), darker(color, 0.28), { lift: 0 });
  line(m, both(d.replace(/ C24[0-9].*/, '')), darker(color, 0.5));
  return m;
}
function tee(color, stripes) {
  neckBack(color);
  twice(SHORT_SLEEVE, (p) => {
    const m = cloth(p, color);
    const side = p[0][0] > 200 ? (q) => q : flip;
    line(m, side(trace('M314 210 L362 187')), darker(color, 0.45), 1.5, 0.6);
    if (stripes) line(m, side(trace('M296 178 L350 150')), stripes, 15, 1);
  });
  const body = cloth(both(TORSO), color);
  if (stripes) for (const y of [196, 252, 308, 364]) line(body, trace('M80 ' + y + ' Q200 ' + (y + 9) + ' 320 ' + y), stripes, 17, 1);
  fold(body, 'M288 212 C274 232 262 240 250 244', color, 6, 0.26);
  fold(body, 'M280 330 C272 370 276 410 272 446', color, 8, 0.2);
  line(body, trace('M90 440 Q200 451 310 440'), darker(color, 0.45), 1.5, 0.6);
  // The ribbed collar.
  const neck = both('M200 118 C224 118 240 104 246 80').slice(0, 25);
  const collar = [...flip(neck).reverse(), ...neck];
  paint(stroked(collar, 14), darker(color, 0.52), 0.95);
  paint(stroked(collar, 10.5), color);
  paint(stroked(move(collar, 0, -3), 3), WHITE, 0.25);
}
function longSleeves(color, cuff) {
  twice(LONG_SLEEVE, (p) => {
    const m = cloth(p, color);
    const right = p[0][0] > 200;
    const side = right ? (q) => q : flip;
    for (const [d, w] of [['M300 230 C312 236 322 236 334 230', 6], ['M308 276 C318 284 330 282 344 274', 6]]) {
      const v = blurred(stroked(side(trace(d)), w), 3);
      paint(times(v, m), darker(color, 0.75), 0.24);
    }
    if (!cuff) return;
    const end = side(trace('M313 350 L361 342 L367 380 Q368 388 360 390 L330 395 Q321 396 319 388 Z'));
    const c = cloth(end, cuff.color ?? color, { round: 7 });
    if (cuff.ribbed) for (let i = 0; i < 8; i++) line(c, side([[317 + i * 6, 348 - i], [323 + i * 6, 394 - i]]), darker(color, 0.5), 1.4, 0.35);
    else { line(c, side(trace('M316 382 L366 374')), darker(color, 0.4), 1.2, 0.5); const [[bx, by]] = side([[330, 370]]); button(bx, by, [246, 244, 238], 3.5); }
  });
}
function shirt(color) {
  neckBack(color, 'M200 66 C220 66 236 70 244 82 C238 106 220 122 200 128');
  longSleeves(color, {});
  const body = cloth(both('M200 124 C220 112 236 98 246 78 L286 94 C280 130 286 170 294 206 C296 290 296 360 298 418 C294 442 266 440 246 452 C230 460 214 462 200 462'), color);
  fold(body, 'M288 212 C274 232 264 240 252 244', color, 6, 0.26);
  fold(body, 'M276 330 C268 370 272 400 266 436', color, 8, 0.2);
  const placket = trace('M189 122 L211 122 L211 470 L189 470 Z');
  paint(times(filled(placket), body), WHITE, 0.16);
  twice('M211 118 L211 470', (p) => line(body, p, darker(color, 0.45), 1.5, 0.7));
  const pocket = trace('M232 200 L276 200 L276 246 Q254 262 232 246 Z');
  paint(times(filled(pocket), body), WHITE, 0.1);
  line(body, [...pocket, pocket[0]], darker(color, 0.45), 1.6, 0.75);
  line(body, trace('M232 210 L276 210'), darker(color, 0.45), 1.2, 0.55);
  for (const y of [158, 206, 254, 302, 350, 398]) button(200, y, [246, 244, 238]);
  twice('M200 122 C214 104 228 86 240 66 Q247 64 250 72 L262 118 Q263 127 254 126 L226 142 Q220 145 216 140 Z', (p) => {
    const m = cloth(p, lighter(color, 0.08), { round: 8 });
    stitch(m, p.map(([x, y]) => [x + (p[0][0] - x) * 0.09 + (x > 200 ? 2 : -2), y - (y - 105) * 0.12]), darker(color, 0.4), 0.5);
  });
  button(200, 126, [246, 244, 238]);
}
function hoodie(color) {
  longSleeves(color, { ribbed: true });
  cloth(both('M200 46 C240 44 268 70 266 112 L250 134 L200 160'), color);
  cloth(both('M200 64 C226 64 244 82 242 110 C236 132 216 146 200 156'), darker(color, 0.42), { lift: 0 });
  const body = cloth(both('M200 160 C226 146 246 128 256 86 L286 94 C280 130 286 170 294 206 C296 280 296 350 297 418 Q250 424 200 424'), color);
  fold(body, 'M288 212 C274 234 262 242 248 248', color, 7, 0.28);
  twice('M200 162 C228 148 250 130 257 90', (p) => line(body, move(p, 0, 6), darker(color, 0.45), 1.5, 0.6));
  const pocket = cloth(both('M200 302 L246 302 Q252 302 254 308 L276 356 L276 398 Q276 404 268 404 L200 405'), lighter(color, 0.05), { round: 8, lift: 0.2 });
  twice('M250 310 L270 358 L270 396', (p) => stitch(pocket, p, darker(color, 0.45), 0.6));
  const hem = cloth(both('M200 418 Q250 418 292 411 Q299 411 299 419 L298 444 Q297 452 288 453 Q246 460 200 460'), color, { round: 8 });
  ribs(hem, color, 106, 296, 410, 460);
  twice('M222 150 C226 180 220 204 224 236', (p) => {
    paint(stroked(move(p, 1.5, 2), 5), SHADE, 0.25);
    paint(stroked(p, 5.5), darker(color, 0.5));
    paint(stroked(p, 3.4), [246, 244, 240]);
    paint(stroked(p.slice(-5), 5), [120, 118, 134]);
  });
}
const LEG = 'M200 88 L266 88 C276 130 282 160 284 210 L292 470 Q292 479 283 480 L232 483 Q223 483 222 474 L204 222 Q203 214 200 214';
function trousers(color, { thread, crease }) {
  cloth(both('M200 64 Q230 64 258 58 L262 84 L200 92'), darker(color, 0.35), { lift: 0 });
  const legs = cloth(both(LEG), color);
  line(legs, trace('M200 90 L200 216'), darker(color, 0.55), 1.8, 0.85);
  fold(legs, 'M206 216 C224 212 240 204 252 194', color, 6, 0.28);
  fold(legs, 'M226 330 C240 338 256 338 270 330', color, 6, 0.2);
  fold(legs, 'M228 352 C242 360 256 360 268 354', color, 5, 0.16);
  if (crease) fold(legs, 'M250 150 L257 470', color, 4, 0.3);
  else { const fade = blurred(filled(trace('M232 170 L262 170 L266 330 L236 330 Z')), 12); paint(times(fade, legs), WHITE, 0.2); paint(times(flipMask(fade), legs), WHITE, 0.2); }
  const seam = thread ?? darker(color, 0.45);
  twice('M226 92 C230 122 250 134 275 134', (p) => { line(legs, p, darker(color, 0.55), 1.8, 0.85); stitch(legs, move(p, 0, 5), seam); });
  stitch(legs, trace('M212 92 L212 168 Q211 184 201 190'), seam);
  twice('M224 464 L292 461', (p) => stitch(legs, p, seam));
  twice('M276 140 C278 200 282 330 285 460', (p) => stitch(legs, p, seam, thread ? 0.55 : 0.35));
  const band = cloth(both('M200 74 Q232 74 258 67 Q264 66 265 72 L268 92 Q268 97 262 98 Q232 104 200 104'), color, { round: 7, lift: 0.22 });
  if (thread) for (const d of ['M137 71 C165 81 235 81 263 71', 'M134 93 C165 101 235 101 266 93']) stitch(band, trace(d), seam);
  twice('M238 64 L245 64 L246 101 L239 101 Z', (p) => cloth(p, color, { round: 3, lift: 0.2 }));
  button(200, 89, thread ? [196, 146, 74] : [226, 216, 190], 6);
}
const flipMask = (m) => m.map((_, i) => m[Math.floor(i / W) * W + (W - 1 - (i % W))]);
function shorts(color) {
  const legs = cloth(both('M200 150 L278 148 C288 200 300 290 308 372 Q309 381 300 383 L222 390 Q213 391 212 382 L204 262 Q203 254 200 254'), color);
  line(legs, trace('M200 150 L200 256'), darker(color, 0.55), 1.8, 0.85);
  fold(legs, 'M206 258 C226 254 246 246 262 234', color, 7, 0.28);
  fold(legs, 'M262 190 C268 240 274 300 276 374', color, 9, 0.18);
  twice('M264 150 C264 190 274 206 292 214', (p) => { line(legs, p, darker(color, 0.55), 1.8, 0.85); stitch(legs, move(p, p[0][0] > 200 ? -5 : 5, 2), darker(color, 0.45)); });
  twice('M214 374 L307 366', (p) => stitch(legs, p, darker(color, 0.5)));
  const band = cloth(both('M200 124 Q240 124 272 118 Q279 117 280 124 L282 150 Q282 157 275 158 Q240 164 200 164'), color, { round: 7 });
  ribs(band, color, 118, 282, 116, 162);
  twice('M206 142 C218 160 214 184 222 208', (p) => {
    paint(stroked(move(p, 1.5, 2), 5), SHADE, 0.3);
    paint(stroked(p, 5.5), darker(color, 0.6));
    paint(stroked(p, 3.4), [244, 240, 226]);
  });
}
function jacket(color) {
  neckBack(color, 'M200 60 C222 60 240 64 248 78 C240 104 222 118 200 122');
  longSleeves(color, { ribbed: true });
  const body = cloth(both('M200 112 C222 108 240 98 248 80 L286 94 C280 130 286 170 294 206 C296 280 297 350 298 414 Q250 420 200 420'), color);
  fold(body, 'M288 212 C274 234 262 242 248 250', color, 7, 0.4);
  fold(body, 'M270 330 C262 360 266 390 262 410', color, 8, 0.3);
  twice('M232 306 L268 270', (p) => { line(body, p, darker(color, 0.8), 7, 0.9); line(body, p, [168, 168, 182], 2.6, 0.95); });
  const hem = cloth(both('M200 415 Q250 415 294 408 Q301 407 301 415 L300 442 Q299 450 290 451 Q246 458 200 458'), color, { round: 8 });
  ribs(hem, lighter(color, 0.25), 104, 298, 406, 458);
  twice('M200 122 C222 118 240 102 247 76 C250 62 240 56 232 58 C226 82 214 96 200 104 Z', (p) => cloth(p, lighter(color, 0.06), { round: 7 }));
  const zip = trace('M200 104 L200 457');
  paint(stroked(zip, 10), darker(color, 0.75));
  paint(stroked(zip, 5), [150, 150, 164]);
  paint(stroked(zip, 5, { dash: [2, 2] }), [214, 214, 224]);
  paint(stroked(trace('M200 116 L200 134'), 7), [120, 120, 134]);
  paint(stroked(trace('M200 117 L200 133'), 4.5), [226, 226, 234]);
}
function coat(color) {
  neckBack(color, 'M200 48 C220 48 236 52 244 62 C238 90 222 110 200 124');
  twice('M272 74 C306 80 322 104 328 150 L350 344 Q351 353 342 355 L316 359 Q307 360 306 351 L282 196 Z', (p) => {
    const m = cloth(p, color);
    const side = p[0][0] > 200 ? (q) => q : flip;
    line(m, side(trace('M303 324 L348 317')), darker(color, 0.45), 1.6, 0.7);
    const [[bx, by]] = side([[334, 338]]);
    button(bx, by, [92, 68, 44], 4);
    paint(times(blurred(stroked(side(trace('M296 214 C308 222 320 220 332 212')), 6), 3), m), darker(color, 0.75), 0.24);
  });
  const body = cloth(both('M200 60 L244 62 L280 76 C276 116 280 150 286 188 C284 250 298 380 306 484 Q306 494 296 495 Q250 502 200 502'), color);
  fold(body, 'M284 196 C272 216 260 222 248 226', color, 6, 0.26);
  fold(body, 'M258 330 C264 390 270 440 272 494', color, 9, 0.24);
  line(body, trace('M218 210 L218 501'), darker(color, 0.5), 1.8, 0.85);
  // Pocket flaps and buttons.
  twice('M240 316 L282 310 L284 328 Q284 332 280 332 L245 337 Q241 337 241 333 Z', (p) => cloth(p, color, { round: 5, lift: 0.25 }));
  for (const y of [306, 362, 418]) button(209, y, [92, 68, 44], 6);
  // The shirt front stays dark so the lapels read, then lapels and collar on top.
  paint(filled(both('M200 74 L238 68 L200 206')), darker(color, 0.5));
  twice('M200 212 C222 176 236 116 240 66 L254 100 L268 104 L258 128 L272 134 C262 168 238 198 200 226 Z', (p) => cloth(p, color, { round: 7, lift: 0.35 }));
  cloth(both('M200 60 C218 60 232 57 240 52 Q250 54 254 64 L268 102 L250 104 C240 94 236 84 232 76 C224 82 212 84 200 84'), lighter(color, 0.06), { round: 6, lift: 0.3 });
  const belt = cloth(both('M200 246 Q250 246 288 240 L288 264 Q250 271 200 271'), darker(color, 0.1), { round: 6, lift: 0.3 });
  stitch(belt, trace('M112 246 C160 252 240 252 288 246'), darker(color, 0.5), 0.5);
  const buckle = trace('M186 238 L216 238 L216 276 L186 276 Z');
  paint(stroked(buckle, 7, { closed: true }), [70, 50, 32]);
  paint(stroked(buckle, 4, { closed: true }), [128, 94, 58]);
}
function dress(color) {
  neckBack(color, 'M200 74 C216 74 230 68 236 62 C236 96 224 126 200 144');
  twice('M252 66 C286 72 304 98 312 134 Q313 141 306 143 C292 148 278 146 264 138 Z', (p) => {
    const m = cloth(p, color);
    line(m, move(p, 0, -6).slice(20, 74), darker(color, 0.5), 1.4, 0.45);
  });
  const skirt = cloth(both('M200 236 L250 232 C264 300 296 390 322 462 Q325 471 316 475 C278 490 238 494 200 494'), color);
  for (const [d, w, a] of [
    ['M212 246 C216 330 218 410 220 492', 8, 0.32], ['M230 244 C246 330 258 410 266 486', 9, 0.34], ['M246 242 C268 320 288 400 304 476', 8, 0.28],
  ]) fold(skirt, d, color, w, a);
  line(skirt, trace('M70 466 C130 486 270 486 330 466'), darker(color, 0.5), 1.4, 0.5);
  const top = cloth(both('M200 134 C216 116 230 92 236 62 L262 68 C258 100 264 122 270 142 C264 176 252 206 252 236 L200 240'), color);
  fold(top, 'M262 160 C250 170 238 172 228 168', color, 6, 0.28);
  fold(top, 'M240 236 C240 216 244 200 250 186', color, 5, 0.26);
  twice('M200 134 C216 116 230 92 236 62', (p) => line(top, move(p, p[0][0] >= 200 && p[20][0] > 200 ? 5 : -5, 3), darker(color, 0.5), 1.4, 0.6));
  const sash = cloth(both('M200 227 Q230 227 254 222 L255 244 Q230 250 200 250'), lighter(color, 0.08), { round: 6, lift: 0.35 });
  line(sash, trace('M145 232 C170 239 230 239 255 232'), darker(color, 0.5), 1.3, 0.5);
}
function skirt(color) {
  const m = cloth(both('M200 134 L262 130 C278 210 304 310 326 398 Q328 407 319 411 C280 424 240 428 200 428'), color);
  for (const [d, w, a] of [
    ['M212 150 C216 240 218 330 220 426', 9, 0.55], ['M232 148 C248 240 260 330 268 420', 9, 0.55], ['M250 146 C272 230 292 320 306 410', 8, 0.5],
  ]) {
    fold(m, d, color, w, a);
    twice(d, (p) => line(m, p, darker(color, 0.8), 1.8, 0.8));
  }
  line(m, trace('M74 402 C140 420 260 420 326 402'), lighter(color, 0.3), 1.4, 0.6);
  const band = cloth(both('M200 110 Q232 110 256 104 Q262 103 263 109 L266 134 Q266 140 260 141 Q232 147 200 147'), lighter(color, 0.05), { round: 7 });
  stitch(band, trace('M136 135 C165 142 235 142 264 135'), lighter(color, 0.4), 0.6);
  button(248, 122, [120, 120, 134], 5);
}
function sneaker(color, dx, dy, k) {
  const p = (d) => move(trace(d), dx, dy, k);
  const accent = [91, 61, 245];
  const grey = darker(color, 0.4);
  cloth(p('M78 150 C70 178 62 214 62 246 L340 254 C352 236 344 214 322 206 C276 194 246 176 226 146 C222 138 214 134 206 138 L176 152 C150 164 122 160 104 142 C94 134 82 138 78 150 Z'), color, { round: 11 });
  const upper = garment.slice();
  // Lining, then the tongue and the lace panel in front of it.
  const mouth = p('M84 148 C92 142 100 146 108 152 C126 164 152 166 178 152 L204 140 C196 162 172 176 146 178 C118 178 92 168 84 148 Z');
  cloth(mouth, darker(accent, 0.15), { round: 7, lift: 0 });
  cloth(p('M190 146 C196 124 212 116 224 124 Q232 130 230 140 L238 164 L206 176 Z'), color, { round: 6, lift: 0.15 });
  cloth(p('M176 172 C190 164 202 156 212 148 C232 178 258 194 288 204 C284 216 270 224 254 222 C222 216 196 200 176 172 Z'), lighter(color, 0.4), { round: 6, lift: 0.18 });
  // Toe cap, heel tab and side stripes.
  cloth(p('M284 206 C312 206 342 212 346 238 L340 254 L276 252 C270 234 272 216 284 206 Z'), color, { round: 9, lift: 0.18 });
  for (const [x, y] of [[300, 220], [313, 222], [306, 230], [319, 232]]) paint(stroked(p('M' + x + ' ' + y + ' L' + (x + 0.1) + ' ' + y), 3 * k), grey);
  cloth(p('M78 150 C72 176 64 210 62 246 L98 247 C96 214 98 184 102 164 Z'), accent, { round: 7, lift: 0.18 });
  for (const x of [0, 24]) line(upper, p('M' + (142 + x) + ' 246 C' + (150 + x) + ' 222 ' + (160 + x) + ' 204 ' + (172 + x) + ' 190'), accent, 10 * k, 0.95);
  for (const [a, b] of [['186 176', '218 152'], ['200 190', '232 168'], ['217 202', '248 182'], ['235 212', '265 193']]) {
    const lace = p('M' + a + ' L' + b);
    paint(stroked(move(lace, 1, 3), 8 * k), SHADE, 0.28);
    paint(stroked(lace, 9 * k), grey);
    paint(stroked(lace, 6 * k), WHITE);
  }
  for (const d of ['M206 146 C186 118 160 128 176 142 C186 150 198 150 206 146', 'M208 146 C218 112 250 116 236 136 C228 146 216 148 208 146', 'M204 148 C194 160 186 166 172 168', 'M210 148 C222 156 236 156 250 152']) {
    paint(stroked(p(d), 7 * k), grey);
    paint(stroked(p(d), 4.4 * k), WHITE);
  }
  // The sole.
  const sole = cloth(p('M60 240 L346 246 Q356 247 355 256 L352 272 Q350 282 339 282 L68 280 Q57 280 56 270 L54 248 Q54 240 60 240 Z'), WHITE, { round: 8 });
  line(sole, p('M54 266 L354 270'), accent, 4 * k, 1);
  line(sole, p('M56 251 L354 256'), grey, 1.4, 0.55, [4, 3]);
}

const c = rgb;
const ART = {
  'tee-white': () => tee(c('#FCFCFE')),
  'tee-navy': () => tee(c('#263F68'), c('#EFEAE0')),
  'shirt-blue': () => shirt(c('#86ADE2')),
  'hoodie-grey': () => hoodie(c('#A5AAB6')),
  'jeans-blue': () => trousers(c('#4673AC'), { thread: c('#E0A64E') }),
  'chinos-khaki': () => trousers(c('#B7A577'), { crease: true }),
  'shorts-olive': () => shorts(c('#7B8A4A')),
  'jacket-black': () => jacket(c('#34343F')),
  'coat-beige': () => coat(c('#D0BA93')),
  'dress-maroon': () => dress(c('#8C2636')),
  'skirt-black': () => skirt(c('#34343F')),
  'sneakers-white': () => { sneaker(c('#F4F4F8'), 34, 28, 0.88); sneaker(c('#F8F8FB'), -10, 158, 1); },
};

// ---- PNG
const crc = (buf) => {
  let v = ~0;
  for (const b of buf) { v ^= b; for (let k = 0; k < 8; k++) v = (v >>> 1) ^ (0xedb88320 & -(v & 1)); }
  return ~v >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const len = Buffer.alloc(4), sum = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, sum]);
};
function png() {
  const stride = W * 3;
  const px = Buffer.from(Uint8ClampedArray.from(image));
  const raw = Buffer.alloc(H * (stride + 1));
  for (let y = 0; y < H; y++) {
    // Each row keeps whichever PNG filter leaves the smallest numbers: smooth shading shrinks a lot.
    let best = Infinity;
    for (const type of [1, 2, 4]) {
      const row = Buffer.alloc(stride + 1);
      row[0] = type;
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? px[y * stride + i - 3] : 0, b = y ? px[(y - 1) * stride + i] : 0, d = i >= 3 && y ? px[(y - 1) * stride + i - 3] : 0;
        const pa = Math.abs(b - d), pb = Math.abs(a - d), pc = Math.abs(a + b - 2 * d);
        const guess = type === 1 ? a : type === 2 ? b : pa <= pb && pa <= pc ? a : pb <= pc ? b : d;
        row[i + 1] = px[y * stride + i] - guess;
        cost += Math.min(row[i + 1], 256 - row[i + 1]);
      }
      if (cost < best) { best = cost; row.copy(raw, y * (stride + 1)); }
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(W, 0);
  head.writeUInt32BE(H, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const out = path.join(__dirname, '..', 'assets', 'sample');
fs.mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const wanted = Object.entries(ART).filter(([name]) => only.length === 0 || only.includes(name));
for (const [name, draw] of wanted) {
  // Drawn once for its outline, so the shadow on the ground can go down first.
  image = new Float32Array(W * H * 3);
  garment = mask();
  draw();
  const ground = blurred(shifted(garment, 3, 9), 7);
  image = new Float32Array(W * H * 3).map((_, i) => BACKGROUND[i % 3]);
  paint(ground, SHADE, 0.11);
  garment = mask();
  draw();
  fs.writeFileSync(path.join(out, name + '.png'), png());
}
console.log(wanted.length + ' pictures written');
