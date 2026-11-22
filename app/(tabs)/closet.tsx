import React, { useCallback, useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Chip, EmptyState, ScreenHeader, TextField } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import { MACRO_CATEGORIES, classById, prettyName } from '../../src/taxonomy/taxonomy';
import type { Garment } from '../../src/features/garments/types';

export default function ClosetScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  const [items, setItems] = useState<Garment[]>([]);
  const [query, setQuery] = useState('');
  const [macro, setMacro] = useState<number | null>(null);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const rows = query.trim()
        ? await garments.search(query)
        : macro != null
          ? await garments.listByMacro(macro)
          : await garments.list();
      if (active) setItems(rows);
    })();
    return () => {
      active = false;
    };
  }, [garments, query, macro]);

  useFocusEffect(load);

  const chips = useMemo(
    () => [
      { id: null as number | null, name: 'All' },
      ...MACRO_CATEGORIES.map((m) => ({ id: m.id as number | null, name: prettyName(m.name) })),
    ],
    [],
  );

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
        {/* Header + search stay fixed; the chip rail and grid sit directly beneath. */}
        <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md }}>
          <ScreenHeader
            title="Closet"
            action={<Button title="+ Add" variant="secondary" onPress={() => router.push('/garment/new')} />}
          />
          <TextField value={query} onChangeText={setQuery} placeholder="Search name, colour or type" />
        </View>

        {/* Compact, horizontally scrolling filter chips. flexGrow:0 keeps the rail at its natural
            height so chips never stretch into tall outlined boxes. */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0, marginTop: spacing.md }}
          contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, alignItems: 'center' }}
        >
          {chips.map((c) => (
            <Chip
              key={String(c.id)}
              label={c.name}
              selected={macro === c.id}
              onPress={() => {
                setQuery('');
                setMacro(c.id);
              }}
            />
          ))}
        </ScrollView>

        {items.length === 0 ? (
          <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
            <EmptyState
              icon="shirt-outline"
              title={query || macro != null ? 'Nothing here yet' : 'Your closet is empty'}
              message={
                query
                  ? 'No garments match your search.'
                  : macro != null
                    ? 'No garments in this category yet.'
                    : 'Add a garment manually, or import photos from the Home tab.'
              }
              action={<Button title="Add a garment" onPress={() => router.push('/garment/new')} />}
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
            contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xxl, gap: spacing.md }}
            showsVerticalScrollIndicator={false}
            initialNumToRender={8}
            windowSize={5}
            removeClippedSubviews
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
                  {g.name}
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
