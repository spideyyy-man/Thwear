import type { PlannerRepository } from '../planner/repository';
import type { PreferencesRepository } from '../preferences/repository';
import type { GarmentRepository } from './repository';

export const AUTO_LAUNDRY = 'auto_laundry';

/** When the preference is on, send what was just worn (by default everything recorded on `date`) to the wash. */
export async function launderWorn(
  repos: { prefs: PreferencesRepository; planner: PlannerRepository; garments: GarmentRepository },
  date: string,
  today: string,
  now: string,
  garmentIds?: string[],
): Promise<void> {
  // Only for today: back-filling an old day says nothing about what is dirty now.
  if (date !== today || (await repos.prefs.get(AUTO_LAUNDRY)) !== 'true') return;
  await repos.garments.setLaundryMany(garmentIds ?? (await repos.planner.wornGarmentIds(date)), now);
}
