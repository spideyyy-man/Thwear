'use dom';
/**
 * Draws an outfit's photos onto one picture. An Expo DOM component like Mannequin3D, because a web
 * view has a canvas and React Native does not. Shows nothing: it hands the finished JPEG back.
 */
import { useEffect, useRef } from 'react';
import { PICTURE, fitWhole, type Rect } from '../features/outfits/picture';

export interface PictureTile {
  rect: Rect;
  /** data: URI, or null to fill the tile with `color`. */
  photo: string | null;
  color: string;
}

async function draw(tiles: PictureTile[], more: number): Promise<string | null> {
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE.width;
  canvas.height = PICTURE.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#F6F5FB';
  ctx.fillRect(0, 0, PICTURE.width, PICTURE.height);
  for (const { rect, photo, color } of tiles) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 28);
    ctx.clip();
    ctx.fillStyle = color;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    if (photo) {
      const img = new Image();
      img.src = photo;
      try {
        await img.decode();
        const to = fitWhole(img.width, img.height, rect);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
        ctx.drawImage(img, to.x, to.y, to.width, to.height);
      } catch {
        // The colour block already drawn stands in for a photo that cannot be read.
      }
    }
    ctx.restore();
  }
  if (more > 0) {
    const text = `+${more} more`;
    ctx.font = '600 34px sans-serif';
    const width = ctx.measureText(text).width + 48;
    // The last tile can reach this corner, so the words bring their own background.
    ctx.fillStyle = '#ECE8FF';
    ctx.beginPath();
    ctx.roundRect(PICTURE.width - 76 - width, PICTURE.height - 140, width, 64, 32);
    ctx.fill();
    ctx.fillStyle = '#16142B';
    ctx.textAlign = 'right';
    ctx.fillText(text, PICTURE.width - 100, PICTURE.height - 96);
  }
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1] ?? null;
}

export default function OutfitPicture({
  tiles,
  more,
  onDone,
}: {
  tiles: PictureTile[];
  more: number;
  /** The JPEG in base64, or null if it could not be drawn. */
  onDone: (image: string | null) => Promise<void>;
  dom?: import('expo/dom').DOMProps;
}) {
  const drawn = useRef(false);
  useEffect(() => {
    if (drawn.current) return; // props are sent again on every native render
    drawn.current = true;
    draw(tiles, more).then(onDone, () => onDone(null));
  }, [tiles, more, onDone]);
  return null;
}
