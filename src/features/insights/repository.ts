import type { SQLiteDB } from '../../db/port';
import type { Garment } from '../garments/types';
import { costPerWearCents } from '../garments/money';
import { addDays, toDateKey } from '../planner/dates';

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
  /** Priced garments that have been worn: by currency, most used first, then highest cost per wear first. */
  costPerWear: CostPerWear[];
  /** Owned garments worn at least once in the last 90 days. */
  wornRecently: number;
  /** Days recorded this calendar month. */
  daysThisMonth: number;
  /** Consecutive recorded days ending today, or yesterday while today is still unrecorded. */
  streak: number;
  /** Spend per purchase year and currency, newest year first. Currencies are never added together. */
  spendByYear: { year: string; currency: string; cents: number }[];
  brands: { brand: string; n: number }[];
}

// Retired garments left the wardrobe, so they no longer count towards any figure here.
const WORN = `SELECT g.*, COUNT(*) AS wears FROM garments g
  JOIN wear_log_garments w ON w.garment_id = g.id WHERE g.retired_at IS NULL GROUP BY g.id`;
const NEVER =
  'FROM garments g WHERE g.retired_at IS NULL AND NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id)';
const PRICED_WORN = `SELECT g.*, COUNT(*) AS wears FROM garments g
  JOIN wear_log_garments w ON w.garment_id = g.id
  WHERE g.purchase_price_cents IS NOT NULL AND g.retired_at IS NULL GROUP BY g.id`;

/** Every figure is a query over the user's own records — nothing is estimated. */
export async function loadInsights(db: SQLiteDB, limit = 5, today = toDateKey(new Date())): Promise<Insights> {
  const totals = await db.getFirstAsync<{ garments: number; available: number; outfits: number; days: number; never: number }>(
    `SELECT (SELECT COUNT(*) FROM garments WHERE retired_at IS NULL) AS garments,
            (SELECT COUNT(*) FROM garments WHERE available = 1 AND retired_at IS NULL) AS available,
            (SELECT COUNT(*) FROM outfits WHERE archived_at IS NULL) AS outfits,
            (SELECT COUNT(*) FROM wear_log) AS days,
            (SELECT COUNT(*) ${NEVER}) AS never`,
  );
  const spend = await db.getAllAsync<{ currency: string; priced: number; spent: number; never: number; unused: number }>(
    `SELECT COALESCE(g.purchase_currency, '') AS currency,
            COUNT(*) AS priced,
            SUM(g.purchase_price_cents) AS spent,
            SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id) THEN 1 ELSE 0 END) AS never,
            SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM wear_log_garments w WHERE w.garment_id = g.id) THEN g.purchase_price_cents ELSE 0 END) AS unused
       FROM garments g WHERE g.purchase_price_cents IS NOT NULL AND g.retired_at IS NULL
      GROUP BY COALESCE(g.purchase_currency, '') ORDER BY spent DESC`,
  );
  // Amounts in different currencies cannot be ranked against each other.
  const pricedWorn = await db.getAllAsync<WornGarment>(
    `${PRICED_WORN} ORDER BY (SELECT COUNT(*) FROM garments p WHERE p.purchase_price_cents IS NOT NULL AND p.retired_at IS NULL
                                AND COALESCE(p.purchase_currency, '') = COALESCE(g.purchase_currency, '')) DESC,
                             COALESCE(g.purchase_currency, ''), (CAST(g.purchase_price_cents AS REAL) / wears) DESC, g.id LIMIT ?`,
    [limit],
  );
  const recent = await db.getFirstAsync<{ n: number }>(
    `SELECT COUNT(DISTINCT g.id) AS n FROM garments g
       JOIN wear_log_garments wg ON wg.garment_id = g.id
       JOIN wear_log w ON w.id = wg.wear_id
      WHERE g.retired_at IS NULL AND w.date > ? AND w.date <= ?`,
    [addDays(today, -90), today],
  );
  const days = (await db.getAllAsync<{ date: string }>('SELECT date FROM wear_log WHERE date <= ? ORDER BY date DESC', [today])).map(
    (d) => d.date,
  );
  let streak = 0;
  let expected = days[0] === today ? today : addDays(today, -1);
  for (const d of days) {
    if (d !== expected) break;
    streak++;
    expected = addDays(expected, -1);
  }
  // Retired garments stay in the yearly figures: the money was still spent.
  const spendByYear = await db.getAllAsync<{ year: string; currency: string; cents: number }>(
    `SELECT substr(purchase_date, 1, 4) AS year, COALESCE(purchase_currency, '') AS currency, SUM(purchase_price_cents) AS cents
       FROM garments WHERE purchase_date IS NOT NULL AND purchase_price_cents IS NOT NULL
      GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC`,
  );
  const brands = await db.getAllAsync<{ brand: string; n: number }>(
    `SELECT MIN(a.value) AS brand, COUNT(*) AS n FROM garment_attributes a
       JOIN garments g ON g.id = a.garment_id
      WHERE a.key = 'brand' AND a.value <> '' AND g.retired_at IS NULL
      GROUP BY LOWER(a.value) ORDER BY n DESC, brand LIMIT ?`,
    [limit],
  );
  return {
    wornRecently: recent?.n ?? 0,
    daysThisMonth: days.filter((d) => d.slice(0, 7) === today.slice(0, 7)).length,
    streak,
    spendByYear,
    brands,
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
        WHERE retired_at IS NULL AND TRIM(COALESCE(color, '')) <> '' GROUP BY LOWER(TRIM(color)) ORDER BY n DESC, color LIMIT ?`,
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
