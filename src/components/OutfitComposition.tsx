import React from 'react';
import { View } from 'react-native';
import { AppText } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { spacing, useTheme } from '../theme';
import { arrangeLook } from '../features/outfits/look';
import { classById, prettyName } from '../taxonomy/taxonomy';

interface Thumbed {
  id: string;
  image_path: string | null;
  class_id: number | null;
}

/** An outfit laid out as a look: clothes large, shoes and accessories in a column beside them. Every photo is shown whole. */
export function OutfitComposition({ garments }: { garments: Thumbed[] }) {
  const t = useTheme();
  if (garments.length === 0) return null;
  const { main, side, more } = arrangeLook(garments, (g) => classById(g.class_id ?? -1)?.macro_category_id ?? null);
  const tile = (g: Thumbed, width: '100%' | '49%' | '32%', ratio: number) => (
    <GarmentThumb key={g.id} uri={g.image_path} fit="contain" style={{ width, aspectRatio: ratio, borderWidth: 1, borderColor: t.border }} />
  );
  const clothes = garments.map((g) => prettyName(classById(g.class_id ?? -1)?.name ?? 'garment')).join(', ');
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={clothes} style={{ flexDirection: 'row', gap: spacing.sm }}>
      <View style={{ flex: 3, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', rowGap: spacing.sm }}>
        {/* One piece fills the area; two or three stand side by side; four make a grid. */}
        {main.map((g) =>
          tile(g, main.length === 1 ? '100%' : main.length === 3 ? '32%' : '49%', main.length === 1 ? 4 / 5 : main.length === 4 ? 1 : 3 / 4),
        )}
      </View>
      {side.length > 0 || more > 0 ? (
        <View style={{ flex: 1, gap: spacing.sm, justifyContent: 'flex-end' }}>
          {side.map((g) => tile(g, '100%', 3 / 4))}
          {more > 0 ? (
            <AppText variant="label" color={t.muted} style={{ textAlign: 'center' }}>+{more} more</AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
