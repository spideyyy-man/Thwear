import { classById, prettyName } from '../../taxonomy/taxonomy';
import type { Garment } from './types';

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
