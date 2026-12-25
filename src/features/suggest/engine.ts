/** Outfit suggestions by rule: no database, no React, no model. The same `random` gives the same look. */
import { COLOR_SWATCHES } from '../garments/colors';
import { garmentLabel } from '../garments/display';
import { fromDateKey } from '../planner/dates';
import { classById } from '../../taxonomy/taxonomy';
import { formatTemperature, type TempUnit } from './temperature';

export interface Piece {
  id: string;
  name: string;
  color: string | null;
  class_id: number | null;
  pattern?: string | null;
  /** Day last worn, 'YYYY-MM-DD', or null when never. */
  lastWorn?: string | null;
}

type Slot = 'top' | 'bottom' | 'full' | 'layer' | 'shoes' | 'extra';

/**
 * What each class is for: its place in a look, the occasions it suits by first letter (Casual, Work,
 * Formal, Sport, Party, Travel, Loungewear), and the lowest and highest °C it is comfortable in.
 * For a layer the lowest is only a preference: a light one is still better than none.
 * Classes that are not here (accessories, "other") are never suggested.
 */
const CLASSES: Record<string, [slot: Slot, suits: string, min?: number, max?: number]> = {
  t_shirt: ['top', 'CSTL'],
  polo: ['top', 'CWST'],
  casual_shirt: ['top', 'CWPT'],
  formal_shirt: ['top', 'WFP'],
  blouse_top: ['top', 'CWFPT'],
  tank_camisole: ['top', 'CSTL', 20],
  crop_top: ['top', 'CPT', 20],
  sweater_pullover: ['top', 'CWTL', -99, 20],
  sweatshirt_hoodie: ['top', 'CSTL', -99, 20],
  kurti: ['top', 'CWPT'],
  kurta: ['top', 'CWFPT'],
  jeans: ['bottom', 'CPT', -99, 28],
  trousers_formal: ['bottom', 'WFP'],
  chinos: ['bottom', 'CWPT'],
  shorts: ['bottom', 'CSTL', 20],
  joggers_trackpants: ['bottom', 'CSTL', -99, 26],
  leggings: ['bottom', 'CSTL'],
  skirt: ['bottom', 'CWFPT', 10],
  palazzo: ['bottom', 'CWPTL', 15],
  dhoti: ['bottom', 'CFP', 10],
  lungi: ['bottom', 'CL', 18],
  churidar_pyjama: ['bottom', 'CWFP'],
  dress: ['full', 'CWFPT', 10],
  jumpsuit: ['full', 'CWPT', 10],
  romper: ['full', 'CPT', 20],
  saree: ['full', 'WFP'],
  salwar_kameez: ['full', 'CWPT'],
  lehenga_choli: ['full', 'FP'],
  anarkali: ['full', 'FP'],
  sharara_gharara: ['full', 'FP'],
  kurta_pyjama_set: ['full', 'CFP'],
  sherwani: ['full', 'FP', -99, 30],
  jacket: ['layer', 'CPT', 5, 18],
  blazer: ['layer', 'WFP', 10, 22],
  coat_overcoat: ['layer', 'CWFPT', -99, 12],
  puffer_winter_coat: ['layer', 'CWSPT', -99, 8],
  cardigan: ['layer', 'CWTL', 10, 22],
  waistcoat_vest: ['layer', 'WFP', 12, 22],
  raincoat: ['layer', 'CWT', 8, 18],
  sneakers: ['shoes', 'CST'],
  casual_shoes: ['shoes', 'CWPT'],
  formal_shoes: ['shoes', 'WFP'],
  loafers: ['shoes', 'CWFPT', 5],
  sandals: ['shoes', 'CT', 20],
  slippers_flipflops: ['shoes', 'CTL', 20],
  heels: ['shoes', 'WFP', 5],
  flats: ['shoes', 'CWFPT', 5],
  boots: ['shoes', 'CWPT', -99, 20],
  sports_shoes: ['shoes', 'CST'],
  ethnic_footwear: ['shoes', 'CFP', 5],
  blouse_choli: ['extra', 'WFP'],
  dupatta: ['extra', 'CWFPT'],
  nehru_jacket: ['extra', 'WFP', 12, 23],
};

/** Pieces that only finish another garment, and the garments each one finishes. */
const FINISHES: Record<string, string[]> = {
  blouse_choli: ['saree'],
  dupatta: ['kurti', 'salwar_kameez', 'lehenga_choli', 'anarkali', 'sharara_gharara'],
  nehru_jacket: ['kurta', 'kurta_pyjama_set'],
};
const ETHNIC_TOPS = ['kurta', 'kurti'];
const ETHNIC_BOTTOMS = ['dhoti', 'lungi', 'churidar_pyjama'];
const ETHNIC_FULL = ['saree', 'salwar_kameez', 'lehenga_choli', 'anarkali', 'sharara_gharara', 'kurta_pyjama_set', 'sherwani'];
/** What each layer is not worn over. Layers that are not here go over anything. */
const NOT_OVER: Record<string, string[]> = {
  jacket: [...ETHNIC_FULL, 'nehru_jacket'],
  blazer: [...ETHNIC_FULL, ...ETHNIC_TOPS, 'nehru_jacket'],
  waistcoat_vest: [...ETHNIC_FULL, ...ETHNIC_TOPS, 'nehru_jacket', 'polo', 'crop_top', 'sweater_pullover', 'dress', 'jumpsuit'],
  cardigan: ['nehru_jacket', 'sweater_pullover', 'sweatshirt_hoodie'],
};
const SHORT_SLEEVES = ['t_shirt', 'polo'];
const SPORTY_BOTTOMS = ['shorts', 'joggers_trackpants'];

const LAYER_BELOW = 16;
const COLD_BELOW = 10;
const WARM_FROM = 24;
const RECENT_DAYS = 2;
const RESTED_DAYS = 60;
const DRAWS = 200;
/** shortcut: a closet with more pairs than this may miss a rare look; raise it when phones allow. */
const PAIRS = 20_000;
/** The choice is among this many of the best looks, none of them this much worse than the best. */
const BEST = 5;
const CLOSE = 4;
/** How many shoes, or layers, are compared for one look: enough to choose well, few enough to stay fast. */
const COMPARED = 12;

const NEUTRALS = new Set(['black', 'white', 'grey', 'navy', 'beige', 'cream', 'khaki', 'brown']);
const HUES = new Map(COLOR_SWATCHES.map((s) => [s.name.toLowerCase(), hueOf(s.hex)]));

function hueOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b) || 1;
  const sixth = max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span;
  return (sixth * 60 + 360) % 360;
}

interface Ready<T> {
  piece: T;
  kind: string;
  slot: Slot;
  suits: string;
  min: number;
  max: number;
}

function ready<T extends Piece>(items: T[]): Ready<T>[] {
  return items.flatMap((piece) => {
    const kind = classById(piece.class_id ?? -1)?.name ?? '';
    const rule = CLASSES[kind];
    if (!rule) return [];
    const [slot, suits, min = -99, max = 99] = rule;
    return [{ piece, kind, slot, suits, min, max }];
  });
}

/** One key per pair whichever way round it is given. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** True when no two of these were blocked from being worn together. */
export function unblocked(ids: string[], blocked: ReadonlySet<string>): boolean {
  return blocked.size === 0 || ids.every((a, i) => ids.slice(i + 1).every((b) => !blocked.has(pairKey(a, b))));
}

function goTogether<T>(top: Ready<T>, bottom: Ready<T>): boolean {
  const ethnic = ETHNIC_TOPS.includes(top.kind);
  if (top.kind === 'kurti' && (bottom.kind === 'dhoti' || bottom.kind === 'lungi')) return false;
  return ETHNIC_BOTTOMS.includes(bottom.kind) ? ethnic : !(ethnic && SPORTY_BOTTOMS.includes(bottom.kind));
}

const pairs = <T extends Piece>(top: Ready<T>, bottom: Ready<T>, blocked: ReadonlySet<string>) =>
  goTogether(top, bottom) && !blocked.has(pairKey(top.piece.id, bottom.piece.id));

/** Every full garment and every top with a bottom, up to `limit` pairs. Goes round the bottoms, so neighbours differ in both. */
function* bases<T extends Piece>(pool: Ready<T>[], blocked: ReadonlySet<string>, limit = Infinity): Generator<Ready<T>[]> {
  for (const p of pool) if (p.slot === 'full') yield [p];
  const tops = pool.filter((p) => p.slot === 'top');
  const bottoms = pool.filter((p) => p.slot === 'bottom');
  for (let step = 0; step < bottoms.length; step++) {
    for (const [i, top] of tops.entries()) {
      if (limit-- <= 0) return;
      const bottom = bottoms[(i + step) % bottoms.length]!;
      if (pairs(top, bottom, blocked)) yield [top, bottom];
    }
  }
}

/** Whether a piece can join a look: not blocked with anything in it, finishing something in it, and worn over it. */
const joins = <T extends Piece>(p: Ready<T>, look: Ready<T>[], blocked: ReadonlySet<string>) =>
  (p.slot !== 'extra' || look.some((l) => FINISHES[p.kind]!.includes(l.kind))) &&
  !look.some((l) => NOT_OVER[p.kind]?.includes(l.kind)) &&
  look.every((l) => !blocked.has(pairKey(l.piece.id, p.piece.id)));

/**
 * The look with the piece of each group that goes best with it. `from` picks where to start looking, so
 * equals take turns. A piece that would spoil a sensible look is left out.
 */
function complete<T extends Piece>(base: Ready<T>[], groups: Ready<T>[][], blocked: ReadonlySet<string>, from: (length: number) => number): Ready<T>[] {
  const keep = sensible(base);
  let look = [...base];
  for (const group of groups) {
    const start = group.length ? from(group.length) : 0;
    let best: { look: Ready<T>[]; score: number } | null = null;
    for (let i = 0, compared = 0; i < group.length && compared < COMPARED; i++) {
      const p = group[(start + i) % group.length]!;
      const next = [...look, p];
      if (!joins(p, look, blocked) || (keep && !sensible(next))) continue;
      compared++;
      const score = harmony(next);
      if (!best || score > best.score) best = { look: next, score };
      if (score === 2) break; // the most harmony() gives
    }
    look = best?.look ?? look;
  }
  return look;
}

const listed = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** How the colours work together, with a reason only when every colour is one the app knows. */
function colours<T extends Piece>(look: Ready<T>[]): { score: number; reason: string | null } {
  const none = { score: 0, reason: null };
  if (look.length < 2) return none;
  const neutrals = new Set<string>();
  const accents = new Map<string, number>();
  for (const { piece, kind } of look) {
    const color = piece.color?.trim().toLowerCase() ?? '';
    const hue = HUES.get(color);
    if (hue === undefined) return none;
    if (NEUTRALS.has(color)) neutrals.add(color);
    else if (color === 'blue' && kind === 'jeans') neutrals.add('blue denim');
    else accents.set(color, hue);
  }
  const names = [...accents.keys()];
  if (neutrals.size + names.length === 1) return { score: 2, reason: `Everything is ${[...neutrals, ...names][0]}.` };
  if (names.length === 0) return { score: 2, reason: `${sentence(listed([...neutrals]))} are neutrals that go together.` };
  if (names.length === 1) return { score: 2, reason: `${sentence(names[0]!)} is the one accent, with ${listed([...neutrals])}.` };
  const hues = [...accents.values()];
  const gaps = hues.flatMap((a, i) => hues.slice(i + 1).map((b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))));
  if (gaps.every((g) => g <= 45)) return { score: 1, reason: `${sentence(listed(names))} are close on the colour wheel.` };
  if (gaps.length === 1 && gaps[0]! >= 150) return { score: 1, reason: `${sentence(listed(names))} are opposites on the colour wheel.` };
  return { score: -2, reason: null };
}

const isPatterned = (p: Piece) => !!p.pattern?.trim() && !/^(solid|plain|none|no)\b/i.test(p.pattern.trim());

const shareOccasion = <T>(look: Ready<T>[]) => [...look[0]!.suits].some((letter) => look.every((p) => p.suits.includes(letter)));
/** False for a sweater with shorts: one is for cold days and the other for warm ones. */
const shareSeason = <T>(look: Ready<T>[]) => Math.max(...look.map((p) => p.min)) < Math.min(...look.map((p) => p.max));
/** Whether there is a day to wear these together. */
const sensible = <T>(look: Ready<T>[]) => shareOccasion(look) && shareSeason(look);

/** Colour, pattern, dressiness and season: what makes pieces work together, whatever the day. */
function harmony<T extends Piece>(look: Ready<T>[]): number {
  return (
    colours(look).score -
    (look.filter((p) => isPatterned(p.piece)).length > 1 ? 1 : 0) -
    (shareOccasion(look) ? 0 : 2) -
    (shareSeason(look) ? 0 : 3)
  );
}

export function daysBetween(from: string, to: string): number {
  return Math.round((fromDateKey(to).getTime() - fromDateKey(from).getTime()) / 86_400_000);
}

/** Days since it was worn; Infinity when it never was. */
const rest = (p: Piece, today: string) => (p.lastWorn ? daysBetween(p.lastWorn, today) : Infinity);

export interface SuggestOptions {
  /** Local day 'YYYY-MM-DD'. */
  today: string;
  occasion?: string | null;
  /** In °C. */
  temperature?: number | null;
  /** How reasons write the temperature. */
  unit?: TempUnit;
  /** Add a layer whatever the temperature. */
  layer?: boolean;
  /** Pairs never to suggest, as pairKey(). */
  blocked?: ReadonlySet<string>;
  /** Keys of looks already shown, newest last. They come back only when nothing else is left. */
  seen?: readonly string[];
  random?: () => number;
}

export interface Look<T> {
  /** The clothes without shoes and layers: the same clothes with other shoes are the same look. */
  key: string;
  pieces: T[];
  /** At most three, each one true of these pieces. */
  reasons: string[];
  /** What was asked for and could not be met. */
  notes: string[];
  /** False when no occasion was asked for, or it had to be left out. */
  suitsOccasion: boolean;
  /** True when these choices make no other look. */
  only: boolean;
}

/**
 * One look from clothes that can be worn now. When nothing suits both the occasion and the temperature,
 * the occasion is left out first, then the temperature, then both, and `notes` says so.
 * `blocked` is true when only the blocked pairs stand in the way.
 */
export function suggest<T extends Piece>(items: T[], options: SuggestOptions): { look: Look<T> | null; blocked: boolean } {
  const { today, occasion = null, temperature = null, unit = 'C', blocked = new Set<string>(), seen = [], random = Math.random } = options;
  const all = ready(items);
  const anywhere = (length: number) => Math.floor(random() * length);
  const pick = <V>(from: V[]): V => from[anywhere(from.length)]!;
  const suits = (p: Ready<T>, forOccasion: string | null) => !forOccasion || p.suits.includes(forOccasion[0]!);
  const comfortable = (p: Ready<T>) => temperature === null || ((p.slot === 'layer' || temperature >= p.min) && temperature <= p.max);
  const isRested = (p: Ready<T>) => rest(p.piece, today) > RECENT_DAYS;
  const rested = (pool: Ready<T>[]) => (pool.some(isRested) ? pool.filter(isRested) : pool);
  const wantsLayer = options.layer || (temperature !== null && temperature < LAYER_BELOW);

  const keyOf = (base: Ready<T>[]) => base.map((p) => p.piece.id).join('|');

  const draw = (pool: Ready<T>[]): Ready<T>[][] => {
    const [fulls, tops, bottoms] = (['full', 'top', 'bottom'] as const).map((slot) => pool.filter((p) => p.slot === slot)) as [Ready<T>[], Ready<T>[], Ready<T>[]];
    const separates = tops.length && bottoms.length ? Math.max(tops.length, bottoms.length) : 0;
    if (!fulls.length && !separates) return [];
    const drawn: Ready<T>[][] = [];
    for (let i = 0; i < DRAWS; i++) {
      if (random() * (fulls.length + separates) < fulls.length) {
        drawn.push([pick(fulls)]);
        continue;
      }
      const [top, bottom] = [pick(tops), pick(bottoms)];
      if (pairs(top, bottom, blocked)) drawn.push([top, bottom]);
    }
    // Chance can miss the few looks that many blocks or mismatches leave, so go through them in turn.
    if (new Set(drawn.filter(sensible).map(keyOf)).size < 2) {
      let found = 0;
      for (const look of bases(pool, blocked, PAIRS)) {
        if (sensible(look)) {
          drawn.push(look);
          if (++found === DRAWS) break;
        } else if (drawn.length < DRAWS) drawn.push(look);
      }
    }
    return drawn;
  };

  /** Layers warm enough for the day, or else the warmest there are. A raincoat only when nothing else is left. */
  const warmLayers = (pool: Ready<T>[]) => {
    const layers = pool.filter((p) => p.slot === 'layer');
    const dry = layers.filter((p) => p.kind !== 'raincoat');
    const choice = dry.length ? dry : layers;
    const enough = Math.max(temperature ?? Infinity, Math.min(...choice.map((p) => p.min)));
    return choice.filter((p) => p.min <= enough);
  };

  const attempts: [occasion: string | null, warmth: boolean][] = [[occasion, true], [null, true], [occasion, false], [null, false]];
  for (const [forOccasion, warmth] of attempts) {
    const pool = all.filter((p) => suits(p, forOccasion) && (!warmth || comfortable(p)));
    const every = draw(pool);
    if (!every.length) continue;
    // Clothes worn lately come after every look the rested ones make; odd pairs only when there is nothing else.
    const isSensible = every.some(sensible);
    const [fresh, any] = [draw(pool.filter(isRested)), every].map((d) => (isSensible ? d.filter(sensible) : d)) as [Ready<T>[][], Ready<T>[][]];
    const drawn = fresh.some((base) => !seen.includes(keyOf(base))) ? fresh : any;

    // These always respect the temperature: no shoes shown is better than sandals in snow.
    const others = all.filter((p) => suits(p, forOccasion) && comfortable(p));
    const groups = [
      ...Object.keys(FINISHES).map((kind) => others.filter((p) => p.kind === kind)),
      wantsLayer ? warmLayers(others) : [],
      others.filter((p) => p.slot === 'shoes'),
    ].map(rested);

    const best = new Map<string, { look: Ready<T>[]; score: number }>();
    for (const base of drawn) {
      const look = complete(base, groups, blocked, anywhere);
      const key = keyOf(base);
      const waited = base.reduce((sum, p) => sum + Math.min(Math.max(rest(p.piece, today), 0), RESTED_DAYS), 0);
      const cold = (wantsLayer && !layerOf(look) ? 10 : 0) + (temperature !== null && temperature < COLD_BELOW && base.some((p) => SHORT_SLEEVES.includes(p.kind)) ? 3 : 0);
      const score = harmony(look) + (3 * waited) / (RESTED_DAYS * base.length) - cold;
      if (score > (best.get(key)?.score ?? -Infinity)) best.set(key, { look, score });
    }
    const ranked = [...best].sort(([, a], [, b]) => b.score - a.score);
    const unseen = ranked.filter(([key]) => !seen.includes(key));
    // Once all have been shown they come round again, the one shown longest ago first.
    const [key, { look }] = unseen.length
      ? pick(unseen.slice(0, BEST).filter(([, { score }]) => score > unseen[0]![1].score - CLOSE))
      : ranked.sort(([a], [b]) => seen.lastIndexOf(a) - seen.lastIndexOf(b))[0]!;

    const layer = layerOf(look);
    const light = !!layer && temperature !== null && temperature < layer.min;
    const degrees = temperature === null ? null : formatTemperature(temperature, unit);
    const lost = [occasion && !forOccasion ? 'occasion' : null, degrees && !warmth ? 'temperature' : null].filter(Boolean);
    const notes: string[] = [];
    if (lost.length) {
      const asked = [occasion, degrees].filter(Boolean).join(' at ');
      notes.push(`Nothing you can wear now makes a look for ${asked}, so the ${lost.join(' and the ')} ${lost.length > 1 ? 'were' : 'was'} left out.`);
    }
    if (wantsLayer && !layer) notes.push('No layer you can wear now goes with this look.');
    if (light) notes.push(`This layer may be too light for ${degrees}.`);

    const warmthReason = !degrees || !warmth || light
      ? null
      : layer
        ? `For ${degrees}, an extra layer: ${garmentLabel(layer.piece)}.`
        : temperature! >= WARM_FROM
          ? `No warm layers, for ${degrees}.`
          : null;
    const reasons = [
      colours(look).reason,
      restReason(look.slice(0, key.split('|').length).map((p) => p.piece), today),
      warmthReason,
      forOccasion ? `Every piece suits ${forOccasion}.` : null,
    ].filter((r) => r !== null);
    return {
      look: { key, pieces: look.map((p) => p.piece), reasons: reasons.slice(0, 3), notes, suitsOccasion: !!forOccasion, only: new Set(any.map(keyOf)).size === 1 },
      blocked: false,
    };
  }
  return { look: null, blocked: blocked.size > 0 && !bases(all, new Set()).next().done };
}

/** Names the piece that waited longest, when a week or more has passed. */
function restReason(pieces: Piece[], today: string): string | null {
  const longest = pieces.reduce((a, b) => (rest(b, today) > rest(a, today) ? b : a));
  const days = rest(longest, today);
  if (days === Infinity) return `No wear recorded yet for ${garmentLabel(longest)}.`;
  return days >= 7 ? `${garmentLabel(longest)}: not worn for ${days} days.` : null;
}

/** The piece worn over the clothes, if any. A Nehru jacket counts. */
const layerOf = <T>(look: Ready<T>[]) => look.find((p) => p.slot === 'layer') ?? look.find((p) => p.kind === 'nehru_jacket');

export interface LookBook<T> {
  /** How many tops with bottoms, and full garments, there are that suit one occasion and season. */
  count: number;
  /** Up to `limit` of them, best first, with shoes when there are any. */
  looks: { key: string; pieces: T[] }[];
  /** Clothes and shoes that are in none of them. */
  unused: T[];
  /** What to do when there are no looks. */
  advice: string | null;
}

/** Every look a set of clothes can make, whatever the day: for a packing list or a capsule. */
export function allLooks<T extends Piece>(items: T[], blocked: ReadonlySet<string> = new Set(), limit = 200): LookBook<T> {
  const all = ready(items);
  const groups = [
    ...Object.keys(FINISHES).map((kind) => all.filter((p) => p.kind === kind)),
    all.filter((p) => p.slot === 'shoes'),
  ];
  const looks: Ready<T>[][] = [];
  const used = new Set<string>();
  let waiting = all.filter((p) => p.slot === 'shoes' || p.slot === 'layer' || p.slot === 'extra');
  let count = 0;
  for (const base of bases(all, blocked)) {
    if (!sensible(base)) continue;
    const drawn = looks.length < limit;
    // Shoes that go equally well take turns.
    if (drawn) looks.push(complete(base, groups, blocked, (length) => count % length));
    for (const p of drawn ? looks.at(-1)! : base) used.add(p.piece.id);
    // Layers are not drawn, nor is anything past the limit: there it is enough that a piece could join.
    waiting = waiting.filter((p) => {
      const fits = (p.slot === 'layer' || !drawn) && joins(p, base, blocked) && sensible([...base, p]);
      if (fits) used.add(p.piece.id);
      return !fits;
    });
    count++;
  }
  const has = (slot: Slot) => all.some((p) => p.slot === slot);
  let advice: string | null = null;
  if (count === 0) {
    if (has('top') && has('bottom')) advice = 'These tops and bottoms do not go together. Add another to make looks.';
    else if (has('top')) advice = 'Add a bottom to make looks.';
    else if (has('bottom')) advice = 'Add a top to make looks.';
    else advice = 'Add a top and a bottom, or a dress, to make looks.';
  }
  return {
    count,
    looks: looks
      .map((look) => ({ key: look.map((p) => p.piece.id).join('|'), pieces: look.map((p) => p.piece), score: harmony(look) }))
      .sort((a, b) => b.score - a.score),
    unused: items.filter((i) => !used.has(i.id) && classById(i.class_id ?? -1)?.parent_category !== 'accessories'),
    advice,
  };
}
