import React from 'react';
import { View } from 'react-native';
import { AppText } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { spacing, useTheme } from '../theme';
import { arrangeLook } from '../features/outfits/look';
import { classById } from '../taxonomy/taxonomy';

interface Thumbed {
  id: string;
  image_path: string | null;
  class_id: number | null;
}

/** An outfit laid out as a look: clothes large, shoes and accessories in a column beside them. */
export function OutfitComposition({ garments }: { garments: Thumbed[] }) {
  const t = useTheme();
  if (garments.length === 0) return null;
  const { main, side, more } = arrangeLook(garments, (g) => classById(g.class_id ?? -1)?.macro_category_id ?? null);
  const tile = (g: Thumbed, width: '100%' | '49%', ratio: number) => (
    <GarmentThumb key={g.id} uri={g.image_path} style={{ width, aspectRatio: ratio, borderWidth: 1, borderColor: t.border }} />
  );
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
      <View style={{ flex: 3, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: spacing.sm }}>
        {/* One piece fills the area; two stand tall side by side; three or four make a grid. */}
        {main.map((g, i) =>
          tile(g, main.length === 1 || (main.length === 3 && i === 0) ? '100%' : '49%', main.length === 1 ? 1 : main.length === 2 ? 3 / 4 : main.length === 3 && i === 0 ? 16 / 9 : 1),
        )}
      </View>
      {side.length > 0 || more > 0 ? (
        <View style={{ flex: 1, gap: spacing.sm }}>
          {side.map((g) => tile(g, '100%', 1))}
          {more > 0 ? (
            <AppText variant="label" color={t.muted} style={{ textAlign: 'center' }}>+{more} more</AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
