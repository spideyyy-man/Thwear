import React from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText, Card, Rule } from './ui';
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
      style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: off ? 0.22 : 1 }}
    >
      <Ionicons name={icon} size={18} color={t.muted} />
    </Pressable>
  );

  return (
    <Card padded={false}>
      {garments.map((g, i) => (
        <View key={g.id}>
          {i > 0 ? <Rule /> : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center', paddingVertical: spacing.sm, paddingLeft: spacing.sm, paddingRight: spacing.xs }}>
            <GarmentThumb uri={g.image_path} fit="contain" style={{ width: 45, aspectRatio: 3 / 4 }} iconSize={18} />
            <Pressable
              accessibilityRole={onOpen ? 'button' : undefined}
              disabled={!onOpen}
              style={{ flexGrow: 1, flexShrink: 1, flexBasis: 140, gap: 1, minHeight: 48, justifyContent: 'center' }}
              onPress={onOpen ? () => onOpen(g.id) : undefined}
            >
              <AppText variant="body" numberOfLines={2}>{garmentLabel(g)}</AppText>
              <AppText variant="caption" color={t.muted} numberOfLines={1}>
                {g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised'}
                {g.retired_at ? ` · ${(g.retired_reason ?? 'Retired').toLowerCase()}` : g.available ? '' : ' · unavailable'}
              </AppText>
            </Pressable>
            {/* One group, so on a narrow phone the three move to their own line together. */}
            <View style={{ flexDirection: 'row', marginLeft: 'auto' }}>
              {control('chevron-up', `Move ${garmentLabel(g)} up`, () => move(i, -1), i === 0)}
              {control('chevron-down', `Move ${garmentLabel(g)} down`, () => move(i, 1), i === garments.length - 1)}
              {control('close', `Remove ${garmentLabel(g)}`, () => onRemove(g.id))}
            </View>
          </View>
        </View>
      ))}
    </Card>
  );
}
