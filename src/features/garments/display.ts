import { classById, prettyName } from '../../taxonomy/taxonomy';
import type { Garment } from './types';

/**
 * Whole calendar days since the garment went into the wash, or null when that is unknown. Days are
 * compared as local date parts, so a daylight-saving change cannot add or remove a day.
 */
export function laundryAgeDays(since: string | null, now: Date = new Date()): number | null {
  if (!since) return null;
  const started = new Date(since);
  if (Number.isNaN(started.getTime())) return null;
  const from = Date.UTC(started.getFullYear(), started.getMonth(), started.getDate());
  const to = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

/**
 * What the UI calls a garment: its name when given, otherwise colour + category (e.g. "Navy Jeans").
 * Computed at render time and never stored, so a later rename or recolour is reflected immediately.
 */
export function garmentLabel(g: Pick<Garment, 'name' | 'color' | 'class_id'>): string {
  const name = g.name?.trim();
  if (name) return name;
  const cls = g.class_id != null ? classById(g.class_id) : undefined;
  const parts = [g.color?.trim(), cls ? prettyName(cls.name) : ''].filter(Boolean);
  return parts.length ? parts.join(' ') : 'Untitled garment';
}
