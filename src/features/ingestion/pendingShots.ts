import type { SQLiteDB } from '../../db/port';
import { serialQueue } from '../../db/serialize';
import { PreferencesRepository } from '../preferences/repository';
import type { CapturedPhoto } from './cameraBuffer';

/** Preference holding photos taken but not yet imported, so they can be offered again if Android closes the app. */
export const PENDING_SHOTS = 'pending_shots';
const oneAtATime = serialQueue();

export async function pendingShots(db: SQLiteDB): Promise<CapturedPhoto[]> {
  // Outside the try: a failed read must not pass for an empty list.
  const saved = await new PreferencesRepository(db).get(PENDING_SHOTS);
  try {
    const list: unknown = JSON.parse(saved ?? '[]');
    return Array.isArray(list) ? list.filter((p) => typeof p?.uri === 'string') : [];
  } catch {
    return [];
  }
}

const change = (db: SQLiteDB, next: (list: CapturedPhoto[]) => CapturedPhoto[]) =>
  oneAtATime(async () => {
    const before = await pendingShots(db);
    const after = next(before);
    if (after.length !== before.length) await new PreferencesRepository(db).set(PENDING_SHOTS, JSON.stringify(after));
  });

export const keepShots = (db: SQLiteDB, shots: CapturedPhoto[]) =>
  change(db, (list) => [...list, ...shots.filter((s) => !list.some((p) => p.uri === s.uri))]);

/** Call once they are imported or the user threw them away. */
export const dropShots = (db: SQLiteDB, uris: string[]) => change(db, (list) => list.filter((p) => !uris.includes(p.uri)));
