import React, { useCallback, useRef, useState } from 'react';
import { Alert, FlatList, ScrollView, View } from 'react-native';
import { useRouter, useScrollToTop } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Card, Chip, EmptyState, Rule, ScreenHeader, Skeleton, TextField } from '../../src/components/ui';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { LoadError, confirmDestructive, errorText, useLoad } from '../../src/components/screen-helpers';
import { spacing, numeric, useTheme } from '../../src/theme';
import { OCCASIONS } from '../../src/features/outfits/validation';
import { formatDay } from '../../src/features/planner/dates';
import { FadeIn, PressableScale, useEntrance } from '../../src/components/motion';
import type { OutfitSort } from '../../src/features/outfits/types';

const SORTS: { key: OutfitSort; label: string }[] = [
  { key: 'updated', label: 'Updated' },
  { key: 'created', label: 'Created' },
  { key: 'worn', label: 'Recently worn' },
];

/** One scrolling line of chips that runs to both screen edges. */
const chipRow = {
  horizontal: true,
  showsHorizontalScrollIndicator: false,
  keyboardShouldPersistTaps: 'handled',
  style: { marginHorizontal: -spacing.lg },
  contentContainerStyle: { gap: spacing.sm, paddingHorizontal: spacing.lg },
} as const;

export default function OutfitsScreen() {
  const t = useTheme();
  const router = useRouter();
  const { outfits, collections } = useDb();
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [occasion, setOccasion] = useState<string | null>(null);
  const [sort, setSort] = useState<OutfitSort>('updated');
  const [archivedView, setArchivedView] = useState(false);

  const fetcher = useCallback(
    async () => ({
      list: await outfits.listSummaries({
        search, occasion, collectionId, sort, archived: archivedView ? 'archived' : 'active',
      }),
      groups: await collections.list(),
    }),
    [outfits, collections, search, occasion, collectionId, sort, archivedView],
  );
  const { data, error, reload } = useLoad(fetcher);
  const entrance = useEntrance(data != null);
  const list = useRef<FlatList>(null);
  useScrollToTop(list);
  const filtered = search.trim() !== '' || occasion != null || collectionId != null;
  const at = SORTS.findIndex((s) => s.key === sort);
  const [sortedBy, nextSort] = [SORTS[at]!, SORTS[(at + 1) % SORTS.length]!];
  const group = data?.groups.find((g) => g.id === collectionId);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top']}>
      <FlatList
        ref={list}
        data={data?.list ?? []}
        keyExtractor={(o) => o.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        initialNumToRender={6}
        windowSize={7}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
        ListHeaderComponentStyle={{ gap: spacing.md }}
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            <ScreenHeader rule title="Outfits" action={<Button title="+ New" accessibilityLabel="New outfit" onPress={() => router.push('/outfit/new')} />} />
            <TextField clearable value={search} onChangeText={setSearch} placeholder="Search outfits" />
            {data && data.groups.length > 0 ? (
              <View style={{ gap: spacing.md }}>
                <AppText variant="eyebrow" color={t.muted}>Collections</AppText>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  {data.groups.map((g) => (
                    <Chip key={g.id} label={`${g.name} · ${g.outfit_count}`} selected={collectionId === g.id} onPress={() => setCollectionId(collectionId === g.id ? null : g.id)} />
                  ))}
                </View>
                {group ? (
                  <Button
                    title="Delete this collection"
                    variant="ghost"
                    onPress={() =>
                      confirmDestructive('Delete collection', `Delete “${group.name}”? Its outfits are kept.`, 'Delete', () => {
                        collections.remove(group.id).then(
                          () => setCollectionId(null),
                          (e) => Alert.alert('Could not delete', errorText(e)),
                        );
                      })
                    }
                  />
                ) : null}
              </View>
            ) : null}
            <ScrollView {...chipRow}>
              {OCCASIONS.map((o) => (
                <Chip key={o} label={o} selected={occasion === o} onPress={() => setOccasion(occasion === o ? null : o)} />
              ))}
              <Chip label="Archived" selected={archivedView} onPress={() => setArchivedView(!archivedView)} />
            </ScrollView>
            <Button
              title={`Sort: ${sortedBy.label}`}
              accessibilityLabel={`Sort: ${sortedBy.label}. Changes to ${nextSort.label}`}
              variant="ghost"
              onPress={() => setSort(nextSort.key)}
              style={{ alignSelf: 'flex-start', marginLeft: -spacing.lg, marginVertical: -spacing.sm }}
            />
          </View>
        }
        ListEmptyComponent={
          error ? (
            <LoadError message={error} onRetry={reload} />
          ) : !data ? (
            <Skeleton height={120} />
          ) : (
            <EmptyState
              icon="albums-outline"
              title={filtered ? 'Nothing matches' : archivedView ? 'No archived outfits' : 'No outfits yet'}
              message={
                filtered
                  ? `No ${archivedView ? 'archived ' : ''}outfits match these filters.`
                  : archivedView
                    ? 'Outfits you archive appear here, with their history kept.'
                    : 'Combine two or more garments into an outfit you can plan and wear.'
              }
              action={
                filtered ? (
                  <Button title="Clear filters" variant="secondary" onPress={() => { setSearch(''); setOccasion(null); setCollectionId(null); }} />
                ) : archivedView ? (
                  <Button title="Show outfits" variant="secondary" onPress={() => setArchivedView(false)} />
                ) : (
                  <Button title="Create your first outfit" onPress={() => router.push('/outfit/new')} />
                )
              }
            />
          )
        }
        renderItem={({ item: o, index }) => (
          <FadeIn index={index} entrance={entrance}>
            <PressableScale onPress={() => router.push(`/outfit/${o.id}`)} accessibilityRole="button">
              <Card style={{ gap: spacing.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                  <AppText variant="heading" numberOfLines={2} style={{ flexShrink: 1 }}>{o.name}</AppText>
                  {o.occasion ? <Badge label={o.occasion} tone="neutral" /> : null}
                  {o.garment_count < 2 ? <Badge label="Incomplete" tone="warn" /> : null}
                </View>
                <Rule />
                <OutfitComposition garments={o.garments} />
                <AppText variant="caption" color={t.muted} style={numeric}>
                  {o.garment_count} garment{o.garment_count === 1 ? '' : 's'} · {o.last_worn ? `last worn ${formatDay(o.last_worn)}` : 'not worn yet'}
                </AppText>
              </Card>
            </PressableScale>
          </FadeIn>
        )}
      />
    </SafeAreaView>
  );
}
