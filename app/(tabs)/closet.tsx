import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Chip, EmptyState, ScreenHeader, Skeleton, TextField } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import { MACRO_CATEGORIES, classById, prettyName } from '../../src/taxonomy/taxonomy';
import type { Garment, GarmentSort } from '../../src/features/garments/types';
import { garmentLabel } from '../../src/features/garments/display';

const SORTS: { key: GarmentSort; label: string }[] = [
  { key: 'recent', label: 'Recent' },
  { key: 'name', label: 'A–Z' },
  { key: 'category', label: 'Category' },
];

export default function ClosetScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  const [items, setItems] = useState<Garment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [macro, setMacro] = useState<number | null>(null);
  const [sort, setSort] = useState<GarmentSort>('recent');
  const [availableOnly, setAvailableOnly] = useState(false);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      // All filters COMBINE in one SQL query (search + category + availability + sort).
      const rows = await garments.query({ search: query, macroId: macro, availableOnly, sort });
      if (active) {
        setItems(rows);
        setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [garments, query, macro, availableOnly, sort]);

  useFocusEffect(load);

  const chips = useMemo(
    () => [
      { id: null as number | null, name: 'All' },
      ...MACRO_CATEGORIES.map((m) => ({ id: m.id as number | null, name: prettyName(m.name) })),
    ],
    [],
  );

  const filtersActive = query.trim() !== '' || macro != null || availableOnly;

  // In a 2-column FlatList a lone final card (odd count) would stretch to full width. Pad odd lists
  // with one invisible spacer cell so every real card keeps its half-width.
  const SPACER = '__spacer__';
  const gridData = useMemo<(Garment | { id: string })[]>(
    () => (items.length % 2 === 1 ? [...items, { id: SPACER }] : items),
    [items],
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top']}>
      <View style={{ flex: 1 }}>
        {/* Header + search stay fixed; the filter rails and grid sit directly beneath. */}
        <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md }}>
          <ScreenHeader
            title="Closet"
            action={<Button title="+ Add" variant="secondary" onPress={() => router.push('/garment/new')} />}
          />
          <TextField value={query} onChangeText={setQuery} placeholder="Search name, colour or type" />
        </View>

        {/* Category filter rail. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0, marginTop: spacing.md }}
          contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, alignItems: 'center' }}
        >
          {chips.map((c) => (
            <Chip key={String(c.id)} label={c.name} selected={macro === c.id} onPress={() => setMacro(c.id)} />
          ))}
        </ScrollView>

        {/* Sort + availability rail. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, alignItems: 'center' }}
        >
          <Ionicons name="swap-vertical-outline" size={16} color={t.muted} />
          {SORTS.map((s) => (
            <Chip key={s.key} label={s.label} selected={sort === s.key} onPress={() => setSort(s.key)} />
          ))}
          <View style={{ width: 1, height: 20, backgroundColor: t.border, marginHorizontal: spacing.xs }} />
          <Chip label="Available" selected={availableOnly} onPress={() => setAvailableOnly((v) => !v)} />
        </ScrollView>

        {!loaded ? (
          <GridSkeleton />
        ) : items.length === 0 ? (
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
            <EmptyState
              icon="shirt-outline"
              title={filtersActive ? 'Nothing matches' : 'Your closet is empty'}
              message={
                filtersActive
                  ? 'No garments match these filters. Try clearing the search or category.'
                  : 'Add a garment manually, or import photos from the Home tab.'
              }
              action={
                filtersActive ? (
                  <Button
                    title="Clear filters"
                    variant="secondary"
                    onPress={() => {
                      setQuery('');
                      setMacro(null);
                      setAvailableOnly(false);
                    }}
                  />
                ) : (
                  <Button title="Add a garment" onPress={() => router.push('/garment/new')} />
                )
              }
            />
          </View>
        ) : (
          /* Virtualized two-column grid: only on-screen cards are mounted, so the Closet stays
             smooth no matter how large the wardrobe grows. */
          <FlatList
            data={gridData}
            keyExtractor={(g) => g.id}
            numColumns={2}
            columnWrapperStyle={{ gap: spacing.md }}
            contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxl, gap: spacing.md }}
            showsVerticalScrollIndicator={false}
            initialNumToRender={8}
            windowSize={5}
            removeClippedSubviews
            ListHeaderComponent={
              <AppText variant="caption" color={t.muted} style={{ marginBottom: spacing.sm }}>
                {items.length} garment{items.length === 1 ? '' : 's'}
                {macro != null ? ` · ${prettyName(MACRO_CATEGORIES.find((m) => m.id === macro)?.name ?? '')}` : ''}
              </AppText>
            }
            renderItem={({ item: g }) => {
              if (!('name' in g)) return <View style={{ flex: 1 }} />;
              return (
                <Pressable
                  onPress={() => router.push(`/garment/${g.id}`)}
                  style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.85 : 1 })}
                >
                  <View
                    style={{
                      aspectRatio: 1,
                      borderRadius: radius.lg,
                      backgroundColor: t.bgElevated,
                      borderWidth: 1,
                      borderColor: t.border,
                      overflow: 'hidden',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {g.image_path ? (
                      <Image source={{ uri: g.image_path }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                    ) : (
                      <Ionicons name="shirt-outline" size={30} color={t.muted} />
                    )}
                    {g.available ? null : (
                      <View
                        style={{
                          position: 'absolute',
                          top: spacing.sm,
                          left: spacing.sm,
                          backgroundColor: 'rgba(0,0,0,0.55)',
                          borderRadius: radius.pill,
                        }}
                      >
                        <Badge label="Unavailable" tone="warn" />
                      </View>
                    )}
                  </View>
                  <AppText variant="label" numberOfLines={1} style={{ marginTop: spacing.sm }}>
                    {garmentLabel(g)}
                  </AppText>
                  <AppText variant="caption" color={t.muted} numberOfLines={1} style={{ marginTop: 2 }}>
                    {g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised'}
                  </AppText>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

/** Two-column placeholder grid shown during the first load, matching the real card dimensions. */
function GridSkeleton() {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, padding: spacing.lg, paddingTop: spacing.sm }}>
      {Array.from({ length: 6 }).map((_, i) => (
        <View key={i} style={{ width: '47%', gap: spacing.sm }}>
          <Skeleton style={{ width: '100%', aspectRatio: 1 }} radius={radius.lg} />
          <Skeleton height={13} width="70%" />
          <Skeleton height={11} width="45%" />
        </View>
      ))}
    </View>
  );
}
