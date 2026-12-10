/** The plain text an outfit shares as: no photo, no link, nothing that leaves the phone by itself. */
import { garmentLabel } from '../garments/display';
import type { Garment } from '../garments/types';
import type { Outfit } from './types';

type ShareableGarment = Pick<Garment, 'name' | 'color' | 'class_id'>;

const FOOTER = 'Shared from thwear';

/**
 * "Oxford shirt (Navy)" — the same label the rest of the app shows, with the colour added when the
 * label is a name, so the reader still knows what it looks like. A garment labelled by its colour
 * does not repeat it.
 */
export function shareItemLabel(g: ShareableGarment): string {
  const label = garmentLabel(g);
  const name = g.name?.trim();
  const colour = g.color?.trim();
  return name && colour ? `${label} (${colour})` : label;
}

/**
 * Name, occasion and the clothes in outfit order, as plain text for `Share.share`. Nothing is
 * read from the database here, so the payload is one pure function that can be checked exactly.
 */
export function outfitShareText(outfit: Pick<Outfit, 'name' | 'occasion'>, garments: ShareableGarment[]): string {
  const lines = [outfit.name.trim()];
  if (outfit.occasion) lines.push(`Occasion: ${outfit.occasion}`);
  if (garments.length > 0) {
    lines.push('');
    for (const g of garments) lines.push(`- ${shareItemLabel(g)}`);
  }
  lines.push('', FOOTER);
  return lines.join('\n');
}
