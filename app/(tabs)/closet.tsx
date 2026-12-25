import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, FlatList, KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, useScrollToTop } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Chip, EmptyState, Rule, ScreenHeader, Skeleton, TextField } from '../../src/components/ui';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { LoadError, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { classById, prettyName } from '../../src/taxonomy/taxonomy';
import type { Garment } from '../../src/features/garments/types';
import { ClosetFilters, NO_FILTERS, filterCount, type Filters } from '../../src/components/ClosetFilters';
import { Suggestions } from '../../src/components/Suggestions';
import { useUndo } from '../../src/components/Undo';
import { snapshotGarments } from '../../src/features/undo/snapshot';
import { garmentLabel, laundryAgeDays } from '../../src/features/garments/display';
import { dateKeyMonthsAgo } from '../../src/features/garments/money';
import { ImageService } from '../../src/services/images';
import { nowIso } from '../../src/services/ids';
import { FadeIn, PressableScale, useEntrance } from '../../src/components/motion';

const spacer = (i: number) => ({ id: `__spacer__${i}` });
type Spacer = ReturnType<typeof spacer>;
type BulkField = 'brand' | 'material' | 'season';

export default function ClosetScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, prefs } = useDb();
  const undo = useUndo();
  const [typed, setTyped] = useState('');
  // Follows the typing after a short pause, so each letter does not run the whole search.
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [filtering, setFiltering] = useState(false);
  // null = normal browsing; a Set = selecting.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [bulkField, setBulkField] = useState<BulkField | null>(null);
  const [bulkValue, setBulkValue] = useState('');
  const { busy, run } = useAction();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), 180);
    return () => clearTimeout(timer);
  }, [typed]);

  const fetcher = useCallback(async () => {
    const [items, options, columnsPref] = await Promise.all([
      garments.query({
        macroId: filters.macro,
        color: filters.color,
        brand: filters.brand,
        material: filters.material,
        season: filters.season,
        size: filters.size,
        retired: filters.retired,
        availableOnly: filters.availableOnly,
        favoritesOnly: filters.favoritesOnly,
        laundryOnly: filters.laundryOnly,
        neverWorn: filters.wear === 'never',
        notWornSince: filters.wear === 'six-months' ? dateKeyMonthsAgo(6) : null,
        sort: filters.sort,
        search: query,
        limit: -1,
      }),
      garments.filterOptions(),
      prefs.get('closet_columns'),
    ]);
    return { items, options, columns: columnsPref === '3' ? 3 : 2 };
  }, [garments, prefs, query, filters]);
  const { data, error, reload } = useLoad(fetcher);
  const entrance = useEntrance(data != null);
  const list = useRef<FlatList<Garment | Spacer>>(null);
  useScrollToTop(list);
  const items = data?.items ?? [];
  // Only act on garments that are visible, so a changed filter can never delete something unseen.
  const chosen = selected ? items.filter((g) => selected.has(g.id)).map((g) => g.id) : [];

  const stopSelecting = useCallback(() => {
    setSelected(null);
    setBulkField(null);
    setBulkValue('');
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!selected) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        stopSelecting();
        return true;
      });
      return () => sub.remove();
    }, [selected, stopSelecting]),
  );

  const toggle = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev ?? []);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const selecting = selected != null;
  const press = useCallback((id: string) => (selecting ? toggle(id) : router.push(`/garment/${id}`)), [selecting, toggle, router]);

  const bulk = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      stopSelecting();
      reload();
    }, 'Nothing was changed');

  function applyBulk(field: BulkField) {
    const ids = chosen;
    void bulk(async () => {
      const before: { id: string; value: string }[] = [];
      for (const id of ids) before.push({ id, value: (await garments.getAttributes(id))[field] ?? '' });
      await garments.setAttributesMany(ids, { [field]: bulkValue }, nowIso());
      undo.offer({
        message: `Set ${field} for ${ids.length} garment${ids.length === 1 ? '' : 's'}`,
        undo: async () => {
          for (const { id, value } of before) await garments.setAttributes(id, { [field]: value }, nowIso());
        },
      });
    });
  }

  function deleteChosen() {
    const ids = chosen;
    confirmDestructive(
      `Delete ${ids.length} garment${ids.length === 1 ? '' : 's'}?`,
      'They are also removed from outfits and wear history.',
      'Delete',
      () =>
        void bulk(async () => {
          const restore = await snapshotGarments(db, ids);
          const { orphanImagePaths } = await garments.removeMany(ids);
          undo.offer({
            message: `Deleted ${ids.length} garment${ids.length === 1 ? '' : 's'}`,
            undo: restore,
            commit: async () => {
              for (const path of orphanImagePaths) await ImageService.deleteFile(path);
            },
          });
        }),
    );
  }

  const active = filterCount(filters);
  const filtersActive = query.trim() !== '' || active > 0;
  function clearFilters() {
    setTyped('');
    setQuery('');
    setFilters((v) => ({ ...NO_FILTERS, sort: v.sort }));
  }

  const columns = data?.columns ?? 2;
  // A short last row would stretch its cards, so pad it with invisible cells.
  const grid: (Garment | Spacer)[] = [...items, ...Array.from({ length: (columns - (items.length % columns)) % columns }, (_, i) => spacer(i))];
  const toggleColumns = () =>
    void run(async () => {
      await prefs.set('closet_columns', columns === 2 ? '3' : '2');
      reload();
    }, 'Could not save the preference');

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top']}>
     <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={bulkField != null}>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md, paddingBottom: spacing.xs }}>
        <ScreenHeader
          rule
          title={selected ? `${chosen.length} selected` : 'Closet'}
          action={
            selected ? (
              <Button title="Cancel" variant="ghost" onPress={stopSelecting} />
            ) : (
              <Button title="+ Add" accessibilityLabel="Add a garment" variant="secondary" onPress={() => router.push('/garment/new')} />
            )
          }
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <TextField clearable value={typed} onChangeText={setTyped} placeholder="Search clothes" label="Search name, colour, brand or type" />
          </View>
          <Button title={active ? `Filter (${active})` : 'Filter'} variant="secondary" onPress={() => setFiltering(true)} />
        </View>
      </View>

      <ClosetFilters
        visible={filtering}
        value={filters}
        colors={data?.options.colors ?? []}
        brands={data?.options.brands ?? []}
        materials={data?.options.materials ?? []}
        seasons={data?.options.seasons ?? []}
        sizes={data?.options.sizes ?? []}
        onChange={setFilters}
        count={data?.items.length}
        onClose={() => setFiltering(false)}
      />

      {error ? (
        <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
          <LoadError message={error} onRetry={reload} />
        </ScrollView>
      ) : !data ? (
        <GridSkeleton />
      ) : items.length === 0 ? (
        <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ padding: spacing.lg }}>
          <EmptyState
            icon="shirt-outline"
            title={filtersActive ? 'Nothing matches' : 'Your closet is empty'}
            message={filtersActive ? 'No garments match these filters.' : 'Add a garment, or import photos of several at once.'}
            action={
              filtersActive ? (
                <Button title="Clear filters" variant="secondary" onPress={clearFilters} />
              ) : (
                <View style={{ gap: spacing.sm }}>
                  <Button title="Add a garment" onPress={() => router.push('/garment/new')} />
                  <Button title="Import photos" variant="secondary" onPress={() => router.push('/ingest')} />
                </View>
              )
            }
          />
        </ScrollView>
      ) : (
        <FlatList
          ref={list}
          style={{ flex: 1 }}
          data={grid}
          extraData={selected}
          keyExtractor={(g) => g.id}
          key={columns}
          numColumns={columns}
          columnWrapperStyle={{ gap: spacing.md }}
          contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xxl, gap: spacing.md }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          initialNumToRender={8}
          windowSize={5}
          removeClippedSubviews
          ListHeaderComponent={
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="caption" color={t.muted} style={numeric}>
                {items.length} garment{items.length === 1 ? '' : 's'}
              </AppText>
              {selected ? (
                <Button title="Select all" variant="ghost" onPress={() => setSelected(new Set(items.map((g) => g.id)))} />
              ) : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {filters.retired ? null : <Button title="Select" accessibilityLabel="Select garments" variant="ghost" onPress={() => setSelected(new Set())} />}
                  <Button title={columns === 2 ? 'Smaller' : 'Larger'} accessibilityLabel={columns === 2 ? 'Show three columns' : 'Show two columns'} variant="ghost" onPress={toggleColumns} />
                  {filtersActive ? <Button title="Clear filters" variant="ghost" onPress={clearFilters} /> : null}
                </View>
              )}
            </View>
          }
          renderItem={({ item, index }) => {
            if (!('name' in item)) return <View style={{ flex: 1 }} />;
            return (
              <GarmentCell
                g={item}
                index={index}
                entrance={entrance}
                on={!!selected?.has(item.id)}
                selecting={selecting}
                onPress={press}
                onLongPress={filters.retired ? undefined : toggle}
              />
            );
          }}
        />
      )}

      {selected && chosen.length > 0 ? (
        <View style={{ gap: spacing.sm, backgroundColor: t.bgElevated }}>
          <Rule />
          <View style={{ gap: spacing.sm, padding: spacing.md }}>
          {bulkField ? (
            <>
              <TextField value={bulkValue} onChangeText={setBulkValue} placeholder={`Set ${bulkField} for ${chosen.length}`} autoFocus />
              {bulkField !== 'season' ? (
                <Suggestions value={bulkValue} options={(bulkField === 'brand' ? data?.options.brands : data?.options.materials) ?? []} onPick={setBulkValue} />
              ) : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button
                  title="Apply"
                  disabled={!bulkValue.trim() || busy}
                  onPress={() => applyBulk(bulkField)}
                  style={{ flex: 1 }}
                />
                <Button title="Back" variant="secondary" onPress={() => setBulkField(null)} style={{ flex: 1 }} />
              </View>
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingVertical: spacing.xs }}>
                {(['brand', 'material', 'season'] as const).map((f) => (
                  <Chip key={f} label={`Set ${f}`} onPress={() => { setBulkValue(''); setBulkField(f); }} />
                ))}
                <Chip label="To laundry" onPress={() => void bulk(() => garments.setLaundryMany(chosen, nowIso()))} />
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Button title="Available" variant="secondary" disabled={busy} onPress={() => void bulk(() => garments.setAvailableMany(chosen, true, nowIso()))} style={{ flexGrow: 1 }} />
                <Button title="Unavailable" variant="secondary" disabled={busy} onPress={() => void bulk(() => garments.setAvailableMany(chosen, false, nowIso()))} style={{ flexGrow: 1 }} />
                <Button title="Delete" variant="danger" disabled={busy} onPress={deleteChosen} style={{ flexGrow: 1 }} />
              </View>
            </>
          )}
          </View>
        </View>
      ) : null}
     </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Memoised: a tap while selecting redraws one cell, not every mounted one. */
const GarmentCell = memo(function GarmentCell({
  g,
  index,
  entrance,
  on,
  selecting,
  onPress,
  onLongPress,
}: {
  g: Garment;
  index: number;
  entrance: { readonly current: boolean };
  on: boolean;
  selecting: boolean;
  onPress: (id: string) => void;
  onLongPress?: (id: string) => void;
}) {
  const t = useTheme();
  const category = g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised';
  const laundryDays = g.in_laundry ? laundryAgeDays(g.laundry_since) : null;
  return (
    <FadeIn index={index} entrance={entrance} style={{ flex: 1 }}>
      <PressableScale
        onPress={() => onPress(g.id)}
        onLongPress={onLongPress && (() => onLongPress(g.id))}
        accessibilityRole="button"
        accessibilityLabel={`${garmentLabel(g)}, ${category}${g.favorite ? ', favourite' : ''}${g.in_laundry ? ', in laundry' : g.available ? '' : ', unavailable'}`}
        accessibilityState={selecting ? { selected: on } : undefined}
      >
        <View style={{ borderWidth: 1, borderColor: on ? t.accent : t.border, borderRadius: radius.lg, overflow: 'hidden' }}>
          <GarmentThumb uri={g.image_path} style={{ borderRadius: 0, borderWidth: 0 }} />
          {g.available ? null : (
            <View style={{ position: 'absolute', top: spacing.sm, left: spacing.sm }}>
              <Badge
                label={g.in_laundry ? (laundryDays ? `In laundry · ${laundryDays}d` : 'In laundry') : 'Unavailable'}
                tone="warn"
              />
            </View>
          )}
          {g.favorite && !on ? (
            <View style={{ position: 'absolute', bottom: spacing.sm, right: spacing.sm, backgroundColor: t.bgElevated, borderRadius: radius.pill, padding: 5 }}>
              <Ionicons name="heart" size={14} color={t.accent} />
            </View>
          ) : null}
          {on ? (
            <View style={{ position: 'absolute', top: spacing.sm, right: spacing.sm, backgroundColor: t.accent, borderRadius: radius.pill, padding: 3 }}>
              <Ionicons name="checkmark" size={16} color={t.onAccent} />
            </View>
          ) : null}
        </View>
        <View style={{ marginTop: spacing.sm, gap: spacing.xxs }}>
          <AppText variant="label" numberOfLines={1}>
            {garmentLabel(g)}
          </AppText>
          <AppText variant="caption" color={t.muted} numberOfLines={1}>
            {category}
          </AppText>
        </View>
      </PressableScale>
    </FadeIn>
  );
});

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
