import React from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from './ui';
import { radius, spacing, useTheme } from '../theme';

interface Thumbed {
  id: string;
  image_path: string | null;
}

/**
 * Visual composition of an outfit: a row of garment thumbnails (with a "+N" overflow tile), used both
 * as the live preview in the builder and the header of the outfit detail. Pure presentation — it takes
 * already-loaded garments and never queries.
 */
export function OutfitComposition({
  garments,
  size = 72,
  max = 5,
}: {
  garments: Thumbed[];
  size?: number;
  max?: number;
}) {
  const t = useTheme();
  if (garments.length === 0) return null;
  const shown = garments.slice(0, max);
  const overflow = garments.length - shown.length;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {shown.map((g) => (
        <View
          key={g.id}
          style={{
            width: size,
            height: size,
            borderRadius: radius.md,
            overflow: 'hidden',
            backgroundColor: t.bgElevated,
            borderWidth: 1,
            borderColor: t.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {g.image_path ? (
            <Image source={{ uri: g.image_path }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
          ) : (
            <Ionicons name="shirt-outline" size={size * 0.34} color={t.muted} />
          )}
        </View>
      ))}
      {overflow > 0 ? (
        <View
          style={{
            width: size,
            height: size,
            borderRadius: radius.md,
            backgroundColor: t.bgElevated,
            borderWidth: 1,
            borderColor: t.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <AppText variant="heading" color={t.muted}>+{overflow}</AppText>
        </View>
      ) : null}
    </View>
  );
}
