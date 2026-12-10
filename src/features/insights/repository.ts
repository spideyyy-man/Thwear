import type { SQLiteDB } from '../../db/port';
import type { Garment } from '../garments/types';
import { costPerWearCents } from '../garments/money';

export type WornGarment = Garment & { wears: number };

/** A priced, worn garment with its cost per wear. */
export type CostPerWear = WornGarment & { perWearCents: number };

/** Purchase totals for one currency. Prices in different currencies are never added together. */
export interface CurrencySpend {
  /** ISO 4217 code, or '' when the price was entered without one. */
  currency: string;
  /** Garments that have a purchase price. */
  priced: number;
  spentCents: number;
  /** Priced garments that have never been worn. */
  neverWornCount: number;
  /** Money tied up in priced garments that have never been worn. */
  unusedCents: number;
}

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
  /** What was spent, and how much of it sits unworn, per currency. Empty until prices are entered. */
  spend: CurrencySpend[];
  /** Priced garments that have been worn, worst value (highest cost per wear) first. */
  costPerWear: CostPerWear[];
}

const WORN = `SELECT g.*, COUNT(*) AS wears FROM garments g
  JOIN wear_log_garments w ON w.garment_id = g.id GROUP BY g.id`;
const NEVER = 'FROM garments g WHERE NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id)';
const PRICED_WORN = `SELECT g.*, COUNT(*) AS wears FROM garments g
  JOIN wear_log_garments w ON w.garment_id = g.id
  WHERE g.purchase_price_cents IS NOT NULL GROUP BY g.id`;

/** Every figure is a query over the user's own records — nothing is estimated. */
export async function loadInsights(db: SQLiteDB, limit = 5): Promise<Insights> {
  const totals = await db.getFirstAsync<{ garments: number; available: number; outfits: number; days: number; never: number }>(
    `SELECT (SELECT COUNT(*) FROM garments) AS garments,
            (SELECT COUNT(*) FROM garments WHERE available = 1) AS available,
            (SELECT COUNT(*) FROM outfits) AS outfits,
            (SELECT COUNT(*) FROM wear_log) AS days,
            (SELECT COUNT(*) ${NEVER}) AS never`,
  );
  const spend = await db.getAllAsync<{ currency: string; priced: number; spent: number; never: number; unused: number }>(
    `SELECT COALESCE(g.purchase_currency, '') AS currency,
            COUNT(*) AS priced,
            SUM(g.purchase_price_cents) AS spent,
            SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id) THEN 1 ELSE 0 END) AS never,
            SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id) THEN g.purchase_price_cents ELSE 0 END) AS unused
       FROM garments g WHERE g.purchase_price_cents IS NOT NULL
      GROUP BY COALESCE(g.purchase_currency, '') ORDER BY spent DESC`,
  );
  const pricedWorn = await db.getAllAsync<WornGarment>(
    `${PRICED_WORN} ORDER BY (CAST(g.purchase_price_cents AS REAL) / wears) DESC, g.id LIMIT ?`,
    [limit],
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
    spend: spend.map((s) => ({
      currency: s.currency,
      priced: s.priced,
      spentCents: s.spent,
      neverWornCount: s.never,
      unusedCents: s.unused,
    })),
    costPerWear: pricedWorn.map((g) => ({
      ...g,
      perWearCents: costPerWearCents(g.purchase_price_cents, g.wears) ?? 0,
    })),
  };
}
