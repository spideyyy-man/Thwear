/** Pure outfit shuffle: no database, no model, just the clothes that can be worn today. */
export interface Shufflable {
  id: string;
  macro: number;
  /** Day last worn, 'YYYY-MM-DD', or null when never. */
  lastWorn: string | null;
}

const TOP = 1;
const BOTTOM = 2;
const OUTER = 3;
const ONE_PIECE = 4;
const ETHNIC = 5;
const FOOTWEAR = 6;

/**
 * A look is either a top with a bottom, or a single one-piece / ethnic garment, plus shoes when there
 * are any. Never-worn and long-unworn clothes are favoured: each pick is the older of two random ones.
 * Returns [] when the clothes cannot make a look.
 */
export function shuffleOutfit<T extends Shufflable>(items: T[], random: () => number = Math.random, outerwear = false): T[] {
  const pick = (macro: number): T | undefined => {
    const pool = items.filter((i) => i.macro === macro);
    if (pool.length === 0) return undefined;
    const a = pool[Math.floor(random() * pool.length)]!;
    const b = pool[Math.floor(random() * pool.length)]!;
    return (a.lastWorn ?? '') <= (b.lastWorn ?? '') ? a : b;
  };
  const singles = items.filter((i) => i.macro === ONE_PIECE || i.macro === ETHNIC);
  const tops = items.filter((i) => i.macro === TOP).length;
  const bottoms = items.filter((i) => i.macro === BOTTOM).length;
  const pairs = tops && bottoms ? Math.max(tops, bottoms) : 0;
  if (!singles.length && !pairs) return [];
  const single = random() * (singles.length + pairs) < singles.length;
  const base = single ? [pick(singles[Math.floor(random() * singles.length)]!.macro)] : [pick(TOP), pick(BOTTOM)];
  return [...base, outerwear ? pick(OUTER) : undefined, pick(FOOTWEAR)].filter((x): x is T => !!x);
}
