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
  const like = (i: number) => Math.hypot(px[i]! - bg[0]!, px[i + 1]! - bg[1]!, px[i + 2]! - bg[2]!) <= tolerance;

  const seen = new Uint8Array(total);
  const stack: number[] = [];
  const visit = (p: number) => {
    if (!seen[p] && like(p * 4)) {
      seen[p] = 1;
      stack.push(p);
    }
  };
  for (let x = 0; x < width; x++) {
    visit(x);
    visit((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * width);
    visit(y * width + width - 1);
  }
  let found = 0;
  while (stack.length) {
    const p = stack.pop()!;
    found++;
    const x = p % width;
    if (x > 0) visit(p - 1);
    if (x < width - 1) visit(p + 1);
    if (p >= width) visit(p - width);
    if (p < total - width) visit(p + width);
  }

  // Almost nothing or almost everything matched: the edges were not a plain background.
  const usable = found > total * 0.02 && found < total * 0.95;
  const sum = [0, 0, 0];
  let count = 0;
  let left = width, top = height, right = -1, bottom = -1;
  for (let p = 0; p < total; p++) {
    if (usable && seen[p]) continue;
    const x = p % width;
    const y = (p - x) / width;
    for (let c = 0; c < 3; c++) sum[c]! += px[p * 4 + c]!;
    count++;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const average = sum.map((v) => Math.round(v / count)) as [number, number, number];
  if (usable) {
    for (let p = 0; p < total; p++) if (seen[p]) for (let c = 0; c < 3; c++) px[p * 4 + c] = average[c]!;
  }
  return { average, box: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}
