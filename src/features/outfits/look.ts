/**
 * Arrange an outfit like a flat-lay: clothes in the main area from the outside in and top down,
 * shoes and accessories in a narrow column beside them.
 */
const ORDER = [3, 1, 4, 5, 2, 6, 7]; // outerwear, upper, one piece, ethnic, bottom, footwear, accessories
const SIDE = new Set([6, 7]);

export function arrangeLook<T>(items: T[], macroOf: (item: T) => number | null): { main: T[]; side: T[]; more: number } {
  const rank = (item: T) => {
    const i = ORDER.indexOf(macroOf(item) ?? -1);
    return i < 0 ? ORDER.indexOf(2) + 0.5 : i; // uncategorised sits after clothing
  };
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  let main = sorted.filter((x) => !SIDE.has(macroOf(x) ?? -1));
  let side = sorted.filter((x) => SIDE.has(macroOf(x) ?? -1));
  if (main.length === 0) [main, side] = [side, []];
  const shown = { main: main.slice(0, 4), side: side.slice(0, 3) };
  return { ...shown, more: items.length - shown.main.length - shown.side.length };
}
