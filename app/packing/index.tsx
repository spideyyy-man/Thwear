import React, { useCallback } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, EmptyState, Rule, Screen, ScreenHeader, Skeleton } from '../../src/components/ui';
import { FadeIn, PressableScale } from '../../src/components/motion';
import { LoadError, useLoad } from '../../src/components/screen-helpers';
import { numeric, spacing, useTheme } from '../../src/theme';
import { packedLabel, packingDates } from '../../src/features/packing/display';

/**
 * Trips in progress. A list is clothes to take somewhere, ticked off as they go into the bag;
 * the clothes stay in the closet throughout.
 */
export default function PackingListsScreen() {
  const t = useTheme();
  const router = useRouter();
  const { packing } = useDb();

  const fetcher = useCallback(() => packing.list(), [packing]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;

  const empty = data != null && data.length === 0;

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.lg }}>
        <ScreenHeader
          rule
          title="Packing"
          subtitle={empty ? 'Lists of clothes to take somewhere' : 'Clothes to take, ticked off as you pack'}
          action={empty ? undefined : <Button title="New" variant="ghost" onPress={() => router.push('/packing/new')} />}
        />

        {!data ? (
          <View style={{ gap: spacing.sm }}>
            <Skeleton height={64} />
            <Skeleton height={64} />
          </View>
        ) : empty ? (
          <EmptyState
            icon="briefcase-outline"
            title="Nothing packed yet"
            message="Make a list for a trip, add clothes from your closet, and tick each one off as it goes into the bag."
            action={<Button title="New packing list" onPress={() => router.push('/packing/new')} />}
          />
        ) : (
          <View>
            {data.map((list, i) => {
              const dates = packingDates(list.start_date, list.end_date);
              return (
                <React.Fragment key={list.id}>
                  {i > 0 ? <Rule /> : null}
                  <PressableScale
                    onPress={() => router.push(`/packing/${list.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${list.name}. ${packedLabel(list.packed_count, list.item_count)}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}
                  >
                    <View style={{ flex: 1, gap: spacing.xxs }}>
                      <AppText variant="label" numberOfLines={2}>{list.name}</AppText>
                      <AppText variant="caption" color={t.muted} numberOfLines={1}>
                        {dates ? `${dates} Â· ` : ''}
                        {packedLabel(list.packed_count, list.item_count)}
                      </AppText>
                    </View>
                    <AppText variant="caption" color={list.item_count > 0 && list.packed_count === list.item_count ? t.success : t.muted} style={numeric}>
                      {list.item_count > 0 ? `${list.packed_count}/${list.item_count}` : ''}
                    </AppText>
                  </PressableScale>
                </React.Fragment>
              );
            })}
          </View>
        )}
      </FadeIn>
    </Screen>
  );
}
