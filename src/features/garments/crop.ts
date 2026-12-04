/** Percent removed from each edge. Pure, so it is tested off-device. */
export interface Trim {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const NO_TRIM: Trim = { top: 0, bottom: 0, left: 0, right: 0 };

const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;

/** Adjust one edge, always leaving at least 20% of the photo in that direction. */
export function trimBy(trim: Trim, edge: keyof Trim, step: number): Trim {
  const max = 80 - trim[OPPOSITE[edge]];
  return { ...trim, [edge]: Math.min(max, Math.max(0, trim[edge] + step)) };
}

/** Whole-pixel rectangle that stays inside the image. */
export function cropRect(width: number, height: number, t: Trim) {
  const originX = Math.floor((width * t.left) / 100);
  const originY = Math.floor((height * t.top) / 100);
  return {
    originX,
    originY,
    width: Math.max(1, width - originX - Math.floor((width * t.right) / 100)),
    height: Math.max(1, height - originY - Math.floor((height * t.bottom) / 100)),
  };
}
