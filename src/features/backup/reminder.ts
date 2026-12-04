export const BACKUP_EVERY_DAYS = 30;

/** What to say about the last backup, and whether to nudge. Nothing to lose means no nudge. */
export function backupStatus(lastIso: string | null, now: Date, hasData: boolean): { label: string; due: boolean } {
  const time = lastIso ? Date.parse(lastIso) : NaN;
  if (Number.isNaN(time)) return { label: 'Never backed up', due: hasData };
  const days = Math.max(0, Math.floor((now.getTime() - time) / 86_400_000));
  const label = days === 0 ? 'Last backup today' : `Last backup ${days} day${days === 1 ? '' : 's'} ago`;
  return { label, due: hasData && days >= BACKUP_EVERY_DAYS };
}
