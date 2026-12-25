/**
 * Separate a garment from a plain background by flooding in from the photo's edges. Background
 * pixels are painted the garment's average colour, so the 3D shape never shows the wall or floor.
 * Returns the garment's bounding box. A busy background leaves the photo as it is.
 */
export function isolate(px: Uint8ClampedArray, width: number, height: number, tolerance = 42) {
  const total = width * height;
  const at = (x: number, y: number) => (y * width + x) * 4;
  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const bg = [0, 1, 2].map((c) => corners.reduce((sum, i) => sum + px[i + c]!, 0) / 4);
  // Squared, because this runs for every pixel.
  const [red, green, blue] = bg as [number, number, number];
  const like = (i: number) => {
    const r = px[i]! - red, g = px[i + 1]! - green, b = px[i + 2]! - blue;
    return r * r + g * g + b * b <= tolerance * tolerance;
  };

  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let found = 0;
  const visit = (p: number, always = false) => {
    if (!seen[p] && (always || like(p * 4))) {
      seen[p] = 1;
      queue[found++] = p;
    }
  };
  const spread = (p: number, always = false) => {
    const x = p % width;
    if (x > 0) visit(p - 1, always);
    if (x < width - 1) visit(p + 1, always);
    if (p >= width) visit(p - width, always);
    if (p < total - width) visit(p + width, always);
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  for (let i = 0; i < found; i++) spread(queue[i]!);

  // Almost nothing or almost everything matched: the edges were not a plain background.
  const usable = found > total * 0.02 && found < total * 0.95;
  // The rim of the garment is half background: take it off, or it shows as a pale outline.
  for (let ring = Math.round(width / 256), from = 0; usable && ring > 0; ring--) {
    const to = found;
    for (; from < to; from++) spread(queue[from]!, true);
  }
  let r = 0, g = 0, b = 0, count = 0;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p++) {
    if (usable && seen[p]) continue;
    r += px[p * 4]!;
    g += px[p * 4 + 1]!;
    b += px[p * 4 + 2]!;
    count++;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    bottom = y;
  }
  const average = [r, g, b].map((v) => Math.round(v / count)) as [number, number, number];
  if (usable) {
    for (let p = 0; p < total; p++) if (seen[p]) for (let c = 0; c < 3; c++) px[p * 4 + c] = average[c]!;
  }
  return { average, box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}
