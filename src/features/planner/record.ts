import { AUTO_LAUNDRY, launderWorn } from '../garments/laundry';
import { toDateKey } from './dates';

/**
 * Make a change to a day's wear record and keep the laundry in step. When clothes worn today go to the wash
 * by themselves, the pieces the day no longer lists come back out of it.
 * shortcut: a piece put in the wash by hand on the same day comes out too, until the wash records why.
 */
export async function recordWear(
  repos: Parameters<typeof launderWorn>[0],
  date: string,
  today: string,
  now: string,
  record: () => Promise<unknown>,
): Promise<void> {
  const { planner, garments, prefs } = repos;
  const auto = date === today && (await prefs.get(AUTO_LAUNDRY)) === 'true';
  const before = auto ? await planner.wornGarmentIds(date) : [];
  await record();
  if (!auto) return;
  await launderWorn(repos, date, today, now);
  const after = await planner.wornGarmentIds(date);
  const dropped = await Promise.all(before.filter((id) => !after.includes(id)).map((id) => garments.getById(id)));
  const clean = dropped.flatMap((g) => (g?.in_laundry && g.laundry_since && toDateKey(new Date(g.laundry_since)) === today ? [g.id] : []));
  await garments.setAvailableMany(clean, true, now);
}
