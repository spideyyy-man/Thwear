import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from './ui';
import { radius, spacing, useTheme } from '../theme';

export interface ColorSwatch {
  name: string;
  hex: string;
}

/** A compact, common garment-colour palette. The stored value is the colour NAME (human, searchable). */
export const COLOR_SWATCHES: ColorSwatch[] = [
  { name: 'Black', hex: '#111318' },
  { name: 'White', hex: '#F5F5F7' },
  { name: 'Grey', hex: '#9CA3AF' },
  { name: 'Navy', hex: '#1E3A5F' },
  { name: 'Blue', hex: '#3B82F6' },
  { name: 'Teal', hex: '#0F9B8E' },
  { name: 'Green', hex: '#2FA84F' },
  { name: 'Olive', hex: '#6B7A3A' },
  { name: 'Yellow', hex: '#EAB308' },
  { name: 'Orange', hex: '#EA7317' },
  { name: 'Red', hex: '#DC2626' },
  { name: 'Pink', hex: '#EC9BB6' },
  { name: 'Purple', hex: '#7C3AED' },
  { name: 'Brown', hex: '#7C4A2D' },
  { name: 'Beige', hex: '#D8C4A0' },
];

/** True when a swatch is light enough that a dark check mark / border reads better on it. */
function isLight(hex: string): boolean {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  // Perceived luminance (ITU-R BT.601).
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.7;
}

/**
 * Horizontal row of tappable colour swatches. Tapping selects a colour (sets the name); tapping the
 * selected one again clears it. Bound to the same `color` string as the free-text field, so a custom
 * typed colour simply leaves every swatch unselected.
 */
export function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  const selected = value.trim().toLowerCase();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: spacing.md, paddingVertical: spacing.xs, paddingRight: spacing.md }}
    >
      {COLOR_SWATCHES.map((s) => {
        const on = selected === s.name.toLowerCase();
        const light = isLight(s.hex);
        return (
          <Pressable
            key={s.name}
            onPress={() => onChange(on ? '' : s.name)}
            accessibilityRole="button"
            accessibilityLabel={s.name}
            accessibilityState={{ selected: on }}
            style={{ alignItems: 'center', width: 46 }}
          >
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: radius.pill,
                backgroundColor: s.hex,
                borderWidth: on ? 3 : 1,
                borderColor: on ? t.accent : light ? t.border : 'rgba(255,255,255,0.15)',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {on ? <Ionicons name="checkmark" size={20} color={light ? '#111' : '#fff'} /> : null}
            </View>
            <AppText variant="caption" color={on ? t.text : t.muted} numberOfLines={1} style={{ marginTop: 2 }}>
              {s.name}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter', 'All-season'] as const;
