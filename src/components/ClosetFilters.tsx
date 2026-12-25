import React from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Chip, Rule, useReducedMotion } from './ui';
import { spacing, useTheme } from '../theme';
import { MACRO_CATEGORIES, prettyName } from '../taxonomy/taxonomy';
import type { GarmentSort } from '../features/garments/types';

/** Wear-based browsing. `neverWorn` and `notWornIn` are mutually exclusive. */
export type WearFilter = 'never' | 'six-months' | null;

export interface Filters {
  macro: number | null;
  color: string | null;
  brand: string | null;
  material: string | null;
  season: string | null;
  size: string | null;
  sort: GarmentSort;
  availableOnly: boolean;
  favoritesOnly: boolean;
  laundryOnly: boolean;
  wear: WearFilter;
  retired: boolean;
}

export const NO_FILTERS: Filters = {
  macro: null, color: null, brand: null, material: null, season: null, size: null, sort: 'recent',
  availableOnly: false, favoritesOnly: false, laundryOnly: false, wear: null, retired: false,
};

/** How many filters narrow the list (sorting does not). */
export const filterCount = (f: Filters) =>
  [f.macro != null, f.color, f.brand, f.material, f.season, f.size, f.availableOnly, f.favoritesOnly, f.laundryOnly, f.wear, f.retired]
    .filter(Boolean).length;

const SORTS: { key: GarmentSort; label: string }[] = [
  { key: 'recent', label: 'Recent' },
  { key: 'oldest', label: 'Oldest' },
  { key: 'name', label: 'A–Z' },
  { key: 'category', label: 'Category' },
  { key: 'most-worn', label: 'Most worn' },
  { key: 'least-worn', label: 'Least worn' },
  { key: 'price', label: 'Price: high' },
  { key: 'cost-per-wear', label: 'Cost per wear' },
];

export function ClosetFilters({
  visible,
  value,
  colors,
  brands,
  materials,
  seasons,
  sizes,
  onChange,
  onClose,
  count,
}: {
  /** How many garments the current choices show. */
  count?: number;
  visible: boolean;
  value: Filters;
  colors: string[];
  brands: string[];
  materials: string[];
  seasons: string[];
  sizes: string[];
  onChange: (next: Filters) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  const group = (title: string, chips: React.ReactNode) => (
    <View style={{ gap: spacing.md }}>
      <AppText variant="eyebrow" color={t.muted} header>{title}</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>{chips}</View>
    </View>
  );
  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <AppText variant="title" header style={{ flex: 1 }}>Filter</AppText>
            <Button title="Reset" variant="ghost" onPress={() => onChange(NO_FILTERS)} />
          </View>
          <Rule />
        </View>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.xl }}>
          {group('Sort', SORTS.map((s) => <Chip key={s.key} label={s.label} selected={value.sort === s.key} onPress={() => set({ sort: s.key })} />))}
          {group('Show', (
            <>
              <Chip label="Favourites" selected={value.favoritesOnly} onPress={() => set({ favoritesOnly: !value.favoritesOnly })} />
              <Chip label="Available" selected={value.availableOnly} onPress={() => set({ availableOnly: !value.availableOnly, laundryOnly: false })} />
              <Chip label="In laundry" selected={value.laundryOnly} onPress={() => set({ laundryOnly: !value.laundryOnly, availableOnly: false })} />
              <Chip label="Retired" selected={value.retired} onPress={() => set({ retired: !value.retired })} />
            </>
          ))}
          {group('Wear', (
            <>
              <Chip label="Never worn" selected={value.wear === 'never'} onPress={() => set({ wear: value.wear === 'never' ? null : 'never' })} />
              <Chip label="Not worn in 6 months" selected={value.wear === 'six-months'} onPress={() => set({ wear: value.wear === 'six-months' ? null : 'six-months' })} />
            </>
          ))}
          {group('Category', MACRO_CATEGORIES.map((m) => (
            <Chip key={m.id} label={prettyName(m.name)} selected={value.macro === m.id} onPress={() => set({ macro: value.macro === m.id ? null : m.id })} />
          )))}
          {sizes.length > 0 ? group('Size', sizes.map((s) => (
            <Chip key={s} label={s} selected={value.size === s} onPress={() => set({ size: value.size === s ? null : s })} />
          ))) : null}
          {colors.length > 0 ? group('Colour', colors.map((c) => (
            <Chip key={c} label={c} selected={value.color === c} onPress={() => set({ color: value.color === c ? null : c })} />
          ))) : null}
          {brands.length > 0 ? group('Brand', brands.map((b) => (
            <Chip key={b} label={b} selected={value.brand === b} onPress={() => set({ brand: value.brand === b ? null : b })} />
          ))) : null}
          {materials.length > 0 ? group('Material', materials.map((m) => (
            <Chip key={m} label={m} selected={value.material === m} onPress={() => set({ material: value.material === m ? null : m })} />
          ))) : null}
          {seasons.length > 0 ? group('Season', seasons.map((s) => (
            <Chip key={s} label={s} selected={value.season === s} onPress={() => set({ season: value.season === s ? null : s })} />
          ))) : null}
        </ScrollView>
        <View style={{ backgroundColor: t.bg }}>
          <Rule />
          <View style={{ padding: spacing.lg }}>
            <Button title={count == null ? 'Show garments' : `Show ${count} garment${count === 1 ? '' : 's'}`} onPress={onClose} />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
