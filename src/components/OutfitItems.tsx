import React from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText, Card } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { spacing, useTheme } from '../theme';
import { garmentLabel } from '../features/garments/display';
import { classById, prettyName } from '../taxonomy/taxonomy';
import type { Garment } from '../features/garments/types';

/** The ordered garment list of an outfit, with move up / down and remove. */
export function OutfitItems({
  garments,
  onReorder,
  onRemove,
  onOpen,
}: {
  garments: Garment[];
  onReorder: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onOpen?: (id: string) => void;
}) {
  const t = useTheme();

  function move(index: number, by: number) {
    const ids = garments.map((g) => g.id);
    const [id] = ids.splice(index, 1);
    ids.splice(index + by, 0, id!);
    onReorder(ids);
  }

  const control = (icon: React.ComponentProps<typeof Ionicons>['name'], label: string, onPress: () => void, off = false) => (
    <Pressable
      onPress={off ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off }}
      style={{ width: 40, height: 48, alignItems: 'center', justifyContent: 'center', opacity: off ? 0.25 : 1 }}
    >
      <Ionicons name={icon} size={20} color={t.muted} />
    </Pressable>
  );

  return (
    <View style={{ gap: spacing.sm }}>
      {garments.map((g, i) => (
        <Card key={g.id} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', padding: spacing.sm }}>
          <GarmentThumb uri={g.image_path} style={{ width: 52 }} iconSize={20} />
          <Pressable style={{ flex: 1 }} onPress={onOpen ? () => onOpen(g.id) : undefined}>
            <AppText variant="body" numberOfLines={1}>{garmentLabel(g)}</AppText>
            <AppText variant="caption" color={t.muted}>
              {g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised'}
              {g.available ? '' : ' · unavailable'}
            </AppText>
          </Pressable>
          {control('chevron-up', `Move ${garmentLabel(g)} up`, () => move(i, -1), i === 0)}
          {control('chevron-down', `Move ${garmentLabel(g)} down`, () => move(i, 1), i === garments.length - 1)}
          {control('close', `Remove ${garmentLabel(g)}`, () => onRemove(g.id))}
        </Card>
      ))}
    </View>
  );
}
