/** Keeps the 3D view responsive while it builds shapes. Pure logic, so it can be checked without a screen. */

/**
 * Do a long job in turns of about `budget` milliseconds, calling `pause` before each so the screen can
 * draw. Null once it is no longer `wanted`; the half-done job can then be handed in again to go on.
 */
export async function inTurns<T>(job: Generator<unknown, T, void>, wanted: () => boolean, pause: () => Promise<void>, budget: number): Promise<T | null> {
  for (;;) {
    await pause();
    if (!wanted()) return null;
    const until = performance.now() + budget;
    do {
      const { done, value } = job.next();
      if (done) return value as T;
    } while (performance.now() < until);
  }
}

/** Put `value` in as the newest entry and let go of the oldest ones beyond `max`. */
export function keep<T>(map: Map<string, T>, key: string, value: T, max: number, letGo: (old: T) => void): T {
  map.delete(key);
  map.set(key, value);
  for (const [name, old] of map) {
    if (map.size <= max) break;
    map.delete(name);
    letGo(old);
  }
  return value;
}
