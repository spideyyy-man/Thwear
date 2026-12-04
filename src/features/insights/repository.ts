import type { SQLiteDB } from '../../db/port';
import type { Garment } from '../garments/types';

export type WornGarment = Garment & { wears: number };

export interface Insights {
  garments: number;
  available: number;
  outfits: number;
  daysWorn: number;
  neverWorn: number;
  mostWorn: WornGarment[];
  /** Worn at least once, fewest first. */
  leastWorn: WornGarment[];
  neverWornSample: Garment[];
  colors: { color: string; n: number }[];
}

const WORN = `SELECT g.*, COUNT(*) AS wears FROM garments g
  JOIN wear_log_garments w ON w.garment_id = g.id GROUP BY g.id`;
const NEVER = 'FROM garments g WHERE NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id)';

/** Every figure is a query over the user's own records — nothing is estimated. */
export async function loadInsights(db: SQLiteDB, limit = 5): Promise<Insights> {
  const totals = await db.getFirstAsync<{ garments: number; available: number; outfits: number; days: number; never: number }>(
    `SELECT (SELECT COUNT(*) FROM garments) AS garments,
            (SELECT COUNT(*) FROM garments WHERE available = 1) AS available,
            (SELECT COUNT(*) FROM outfits) AS outfits,
            (SELECT COUNT(*) FROM wear_log) AS days,
            (SELECT COUNT(*) ${NEVER}) AS never`,
  );
  return {
    garments: totals?.garments ?? 0,
    available: totals?.available ?? 0,
    outfits: totals?.outfits ?? 0,
    daysWorn: totals?.days ?? 0,
    neverWorn: totals?.never ?? 0,
    mostWorn: await db.getAllAsync<WornGarment>(`${WORN} ORDER BY wears DESC, g.id LIMIT ?`, [limit]),
    leastWorn: await db.getAllAsync<WornGarment>(`${WORN} ORDER BY wears ASC, g.id LIMIT ?`, [limit]),
    neverWornSample: await db.getAllAsync<Garment>(`SELECT g.* ${NEVER} ORDER BY g.created_at, g.id LIMIT ?`, [limit]),
    colors: await db.getAllAsync<{ color: string; n: number }>(
      `SELECT MIN(TRIM(color)) AS color, COUNT(*) AS n FROM garments
        WHERE TRIM(COALESCE(color, '')) <> '' GROUP BY LOWER(TRIM(color)) ORDER BY n DESC, color LIMIT ?`,
      [limit],
    ),
  };
}
