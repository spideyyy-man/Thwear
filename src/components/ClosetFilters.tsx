import React from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Chip, useReducedMotion } from './ui';
import { spacing, useTheme } from '../theme';
import { MACRO_CATEGORIES, prettyName } from '../taxonomy/taxonomy';
import type { GarmentSort } from '../features/garments/types';

export interface Filters {
  macro: number | null;
  color: string | null;
  brand: string | null;
  sort: GarmentSort;
  availableOnly: boolean;
  favoritesOnly: boolean;
  laundryOnly: boolean;
}

export const NO_FILTERS: Filters = {
  macro: null, color: null, brand: null, sort: 'recent', availableOnly: false, favoritesOnly: false, laundryOnly: false,
};

/** How many filters narrow the list (sorting does not). */
export const filterCount = (f: Filters) =>
  [f.macro != null, f.color, f.brand, f.availableOnly, f.favoritesOnly, f.laundryOnly].filter(Boolean).length;

const SORTS: { key: GarmentSort; label: string }[] = [
  { key: 'recent', label: 'Recent' },
  { key: 'name', label: 'A–Z' },
  { key: 'category', label: 'Category' },
];

export function ClosetFilters({
  visible,
  value,
  colors,
  brands,
  onChange,
  onClose,
}: {
  visible: boolean;
  value: Filters;
  colors: string[];
  brands: string[];
  onChange: (next: Filters) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  const group = (title: string, chips: React.ReactNode) => (
    <View style={{ gap: spacing.md }}>
      <AppText variant="eyebrow" color={t.muted}>{title}</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>{chips}</View>
    </View>
  );
  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.lg }}>
          <AppText variant="title">Filter</AppText>
          <Button title="Reset" variant="ghost" onPress={() => onChange(NO_FILTERS)} />
        </View>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.xl }}>
          {group('Sort', SORTS.map((s) => <Chip key={s.key} label={s.label} selected={value.sort === s.key} onPress={() => set({ sort: s.key })} />))}
          {group('Show', (
            <>
              <Chip label="Favourites" selected={value.favoritesOnly} onPress={() => set({ favoritesOnly: !value.favoritesOnly })} />
              <Chip label="Available" selected={value.availableOnly} onPress={() => set({ availableOnly: !value.availableOnly, laundryOnly: false })} />
              <Chip label="In laundry" selected={value.laundryOnly} onPress={() => set({ laundryOnly: !value.laundryOnly, availableOnly: false })} />
            </>
          ))}
          {group('Category', MACRO_CATEGORIES.map((m) => (
            <Chip key={m.id} label={prettyName(m.name)} selected={value.macro === m.id} onPress={() => set({ macro: value.macro === m.id ? null : m.id })} />
          )))}
          {colors.length > 0 ? group('Colour', colors.map((c) => (
            <Chip key={c} label={c} selected={value.color === c} onPress={() => set({ color: value.color === c ? null : c })} />
          ))) : null}
          {brands.length > 0 ? group('Brand', brands.map((b) => (
            <Chip key={b} label={b} selected={value.brand === b} onPress={() => set({ brand: value.brand === b ? null : b })} />
          ))) : null}
        </ScrollView>
        <View style={{ padding: spacing.lg }}>
          <Button title="Show garments" onPress={onClose} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}
