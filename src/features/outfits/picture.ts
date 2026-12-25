/** Where each photo goes on the picture an outfit is shared as. Pure numbers, drawn by OutfitPicture. */
import { arrangeLook } from './look';

export const PICTURE = { width: 1080, height: 1350 };
const MARGIN = 60;
const GAP = 24;
const SIDE = 240;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clothes large on the left, shoes and accessories in a column on the right, as in the app. */
export function pictureLayout<T>(items: T[], macroOf: (item: T) => number | null): { tiles: { item: T; rect: Rect }[]; more: number } {
  const { main, side, more } = arrangeLook(items, macroOf);
  const height = PICTURE.height - MARGIN * 2;
  const width = PICTURE.width - MARGIN * 2 - (side.length ? SIDE + GAP : 0);
  const half = (width - GAP) / 2;
  const row = (height - GAP) / 2;
  const right = MARGIN + half + GAP;
  const below = MARGIN + row + GAP;
  const places: Rect[] =
    main.length === 1
      ? [{ x: MARGIN, y: MARGIN, width, height }]
      : main.length === 2
        ? [MARGIN, below].map((y) => ({ x: MARGIN, y, width, height: row }))
        : main.length === 3
          ? [
              { x: MARGIN, y: MARGIN, width, height: row },
              { x: MARGIN, y: below, width: half, height: row },
              { x: right, y: below, width: half, height: row },
            ]
          : [MARGIN, below].flatMap((y) => [MARGIN, right].map((x) => ({ x, y, width: half, height: row })));
  return {
    tiles: [
      ...main.map((item, i) => ({ item, rect: places[i]! })),
      ...side.map((item, i) => ({ item, rect: { x: PICTURE.width - MARGIN - SIDE, y: MARGIN + i * (SIDE * 1.25 + GAP), width: SIDE, height: SIDE * 1.25 } })),
    ],
    more,
  };
}

/** Where a whole photo goes in the middle of a tile, as large as fits, without cropping or stretching it. */
export function fitWhole(width: number, height: number, tile: Rect): Rect {
  const scale = Math.min(tile.width / width, tile.height / height);
  const w = width * scale;
  const h = height * scale;
  return { x: tile.x + (tile.width - w) / 2, y: tile.y + (tile.height - h) / 2, width: w, height: h };
}
