import type { SQLiteDB } from '../../db/port';
import { garmentLabel } from '../garments/display';
import type { Garment } from '../garments/types';
import { daysBetween, pairKey, unblocked, type Piece } from './engine';

export interface ClosetPiece extends Garment, Piece {
  color: string | null;
  lastWorn: string | null;
  /** 1 while it needs mending. */
  repair: number;
}

export interface SavedOutfit {
  id: string;
  name: string;
  occasion: string | null;
  lastWorn: string | null;
  garments: ClosetPiece[];
}

export interface SuggestData {
  /** Clothes that can be worn now: owned, available and not waiting for a repair. */
  closet: ClosetPiece[];
  outfits: SavedOutfit[];
  /** Pairs never to suggest, as pairKey(). */
  blocked: Set<string>;
}

/** Why a garment cannot be worn now, or null when it can. */
function problem(g: ClosetPiece): string | null {
  if (g.retired_at) return 'no longer in your closet';
  if (g.in_laundry) return 'in the wash';
  if (g.repair) return 'waiting for a repair';
  return g.available ? null : 'marked unavailable';
}

export async function loadBlockedPairs(db: SQLiteDB): Promise<Set<string>> {
  const rows = await db.getAllAsync<{ garment_a: string; garment_b: string }>('SELECT garment_a, garment_b FROM blocked_pairs');
  return new Set(rows.map((r) => pairKey(r.garment_a, r.garment_b)));
}

export async function loadSuggestData(db: SQLiteDB): Promise<SuggestData> {
  const [garments, outfits, links, blocked] = await Promise.all([
    db.getAllAsync<ClosetPiece>(
      `SELECT g.*,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'pattern') AS pattern,
              EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'repair') AS repair,
              (SELECT MAX(w.date) FROM wear_log_garments wg JOIN wear_log w ON w.id = wg.wear_id WHERE wg.garment_id = g.id) AS lastWorn
         FROM garments g ORDER BY g.created_at DESC, g.id`,
    ),
    db.getAllAsync<Omit<SavedOutfit, 'garments'>>(
      `SELECT o.id, o.name, o.occasion, (SELECT MAX(w.date) FROM wear_log w WHERE w.outfit_id = o.id) AS lastWorn
         FROM outfits o WHERE o.archived_at IS NULL ORDER BY o.created_at, o.id`,
    ),
    db.getAllAsync<{ outfit_id: string; garment_id: string }>(
      'SELECT outfit_id, garment_id FROM outfit_garments ORDER BY position IS NULL, position, garment_id',
    ),
    loadBlockedPairs(db),
  ]);
  const byId = new Map(garments.map((g) => [g.id, g]));
  const inOutfit = new Map<string, ClosetPiece[]>(outfits.map((o) => [o.id, []]));
  for (const l of links) {
    const garment = byId.get(l.garment_id);
    if (garment) inOutfit.get(l.outfit_id)?.push(garment);
  }
  return {
    closet: garments.filter((g) => !problem(g)),
    outfits: outfits.map((o) => ({ ...o, garments: inOutfit.get(o.id)! })),
    blocked,
  };
}

/** Saved outfits that can be worn now, longest unworn first, or why there are none. */
export function readyOutfits(
  outfits: SavedOutfit[],
  { occasion = null, blocked = new Set() }: { occasion?: string | null; blocked?: ReadonlySet<string> } = {},
): { ready: SavedOutfit[]; why: string | null } {
  const wanted = outfits.filter((o) => o.garments.length > 0 && (!occasion || o.occasion === occasion));
  if (wanted.length === 0) {
    return { ready: [], why: occasion ? `None of your saved outfits is marked ${occasion}.` : 'You have not saved an outfit yet.' };
  }
  const checked = wanted.map((outfit) => ({
    outfit,
    problems: [
      ...outfit.garments.flatMap((g) => {
        const why = problem(g);
        return why ? [`${garmentLabel(g)}: ${why}`] : [];
      }),
      ...(unblocked(outfit.garments.map((g) => g.id), blocked) ? [] : ['two pieces you marked as not together']),
    ],
  }));
  const ready = checked
    .filter((c) => c.problems.length === 0)
    .map((c) => c.outfit)
    .sort((a, b) => (a.lastWorn ?? '').localeCompare(b.lastWorn ?? ''));
  if (ready.length) return { ready, why: null };
  const closest = checked.reduce((a, b) => (b.problems.length < a.problems.length ? b : a));
  return { ready, why: `The closest is ${closest.outfit.name}, held up by this: ${closest.problems.join('; ')}.` };
}

/** What can truly be said about a saved outfit. */
export function outfitReasons(outfit: SavedOutfit, today: string): string[] {
  const days = outfit.lastWorn ? daysBetween(outfit.lastWorn, today) : null;
  let worn = 'No wear recorded for this outfit yet.';
  if (days !== null) worn = days <= 0 ? 'Already recorded for today.' : days === 1 ? 'Last worn yesterday.' : `Last worn ${days} days ago.`;
  return outfit.occasion ? [worn, `Saved for ${outfit.occasion}.`] : [worn];
}

/** Never suggest these two together again. The smaller id is stored first, so a pair has one row. */
export async function blockPair(db: SQLiteDB, a: string, b: string, createdAt: string): Promise<void> {
  const [first, second] = a < b ? [a, b] : [b, a];
  // Undo can come after a garment was deleted: then there is nothing left to block.
  await db.runAsync(
    `INSERT OR IGNORE INTO blocked_pairs (garment_a, garment_b, created_at) SELECT ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM garments WHERE id = ?) AND EXISTS (SELECT 1 FROM garments WHERE id = ?)`,
    [first, second, createdAt, first, second],
  );
}

export async function unblockPair(db: SQLiteDB, a: string, b: string): Promise<void> {
  const [first, second] = a < b ? [a, b] : [b, a];
  await db.runAsync('DELETE FROM blocked_pairs WHERE garment_a = ? AND garment_b = ?', [first, second]);
}

/** Allows every pair again. Returns how to put the blocks back. */
export async function clearBlockedPairs(db: SQLiteDB): Promise<() => Promise<void>> {
  const rows = await db.getAllAsync<{ garment_a: string; garment_b: string; created_at: string }>('SELECT * FROM blocked_pairs');
  await db.runAsync('DELETE FROM blocked_pairs');
  return async () => {
    for (const r of rows) await blockPair(db, r.garment_a, r.garment_b, r.created_at);
  };
}
