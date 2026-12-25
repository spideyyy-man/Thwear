import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import OutfitPicture, { type PictureTile } from './OutfitPicture';
import { pictureLayout } from '../features/outfits/picture';
import { garmentHex, photoData } from '../features/studio/photo';
import { classById } from '../taxonomy/taxonomy';
import type { Garment } from '../features/garments/types';

// In the thumbnail folder, which "Delete all data" empties. The next picture replaces this one: the
// app it was shared with may still be reading it, so it cannot be deleted straight away.
const DIR = (FileSystem.cacheDirectory ?? '') + 'thumbs/';
const FILE = DIR + 'outfit-picture.jpg';
const PATIENCE_MS = 20000;

/** Shares an outfit as one picture. Render `canvas` somewhere on the screen; it is not visible. */
export function useSharePicture() {
  const [job, setJob] = useState<{ tiles: PictureTile[]; more: number } | null>(null);
  const finish = useRef<(image: string | null) => void>(() => {});
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      finish.current(null);
    };
  }, []);
  const onDone = useCallback(async (image: string | null) => finish.current(image), []);

  const share = useCallback(async (garments: Garment[]) => {
    if (!(await Sharing.isAvailableAsync())) {
      Alert.alert('Sharing is not available', 'This phone cannot share pictures from the app.');
      return;
    }
    const { tiles, more } = pictureLayout(garments, (g) => classById(g.class_id ?? -1)?.macro_category_id ?? null);
    const drawn: PictureTile[] = [];
    for (const { item: g, rect } of tiles) {
      drawn.push({ rect, photo: g.image_path ? await photoData(g.image_path, 900) : null, color: garmentHex(g.color) });
    }
    if (left.current) return;
    const image = await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), PATIENCE_MS);
      finish.current = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      setJob({ tiles: drawn, more });
    });
    if (left.current) return;
    setJob(null);
    if (!image) throw new Error('The picture could not be drawn on this phone.');
    await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
    await FileSystem.writeAsStringAsync(FILE, image, { encoding: FileSystem.EncodingType.Base64 });
    await Sharing.shareAsync(FILE, { mimeType: 'image/jpeg', dialogTitle: 'Share picture' });
  }, []);

  const canvas = job ? (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
    >
      <OutfitPicture tiles={job.tiles} more={job.more} onDone={onDone} dom={{ scrollEnabled: false, style: { width: 1, height: 1 } }} />
    </View>
  ) : null;
  return { share, canvas };
}
