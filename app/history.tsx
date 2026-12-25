import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, EmptyState, Rule, Screen, SectionHeader, Skeleton } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { FadeIn, PressableScale } from '../src/components/motion';
import { LoadError, useLoad } from '../src/components/screen-helpers';
import { numeric, spacing, useTheme } from '../src/theme';
import { formatDay, formatMonth } from '../src/features/planner/dates';

/** Days per page; the list adds one more so it can tell whether older days exist. */
const PAGE = 20;
/** How many days were open last time. Opening one leaves this screen, so coming back must not start over. */
let opened = PAGE;

function monthKey(date: string): string {
  return date.slice(0, 7);
}

/**
 * The whole wear log, newest first, with the clothes worn each day. Wear records snapshot their
 * garments, so a day keeps reading the same after an outfit is edited or deleted. Tapping a day opens
 * it in the planner, where the record can be changed or cleared.
 */
export default function WearHistoryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { planner } = useDb();
  const [limit, setLimit] = useState(opened);

  const fetcher = useCallback(async () => ({ limit, days: await planner.historyPage(limit + 1) }), [planner, limit]);
  const { data, error, reload } = useLoad(fetcher);

  // The days already open stay on screen while older ones load, and when that fails.
  const older = data != null && data.limit < limit;
  const loading = older && !error;
  const rows = data ? data.days.slice(0, data.limit) : [];
  const hasMore = data != null && data.days.length > data.limit;

  const loadMore = () => {
    if (older) return reload();
    opened = limit + PAGE;
    setLimit(opened);
  };

  if (error && !older) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;

  const empty = data != null && data.days.length === 0;

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.lg }}>
        <AppText variant="lede" color={t.muted}>
          {empty ? 'Every day you wear something, it is recorded here.' : 'Every day you have recorded, newest first.'}
        </AppText>

        {!data ? (
          <View style={{ gap: spacing.sm }}>
            <Skeleton height={72} />
            <Skeleton height={72} />
            <Skeleton height={72} />
          </View>
        ) : empty ? (
          <EmptyState
            icon="calendar-outline"
            title="Nothing worn yet"
            message="Mark a day as worn from Plan, or log individual clothes, and it will appear here with the pieces you had on."
            action={<Button title="Open Plan" variant="secondary" onPress={() => router.dismissTo('/plan')} />}
          />
        ) : (
          <View>
            {rows.map((w, i) => {
              const firstOfMonth = i === 0 || monthKey(rows[i - 1]!.date) !== monthKey(w.date);
              return (
                <React.Fragment key={w.id}>
                  {firstOfMonth ? (
                    <View style={{ paddingTop: i === 0 ? 0 : spacing.lg }}>
                      <SectionHeader title={formatMonth(w.date)} />
                      <Rule />
                    </View>
                  ) : (
                    <Rule />
                  )}
                  <PressableScale
                    onPress={() => router.dismissTo({ pathname: '/plan', params: { date: w.date } })}
                    accessibilityRole="button"
                    accessibilityLabel={`${formatDay(w.date)}, ${w.outfit_name}`}
                    style={{ gap: spacing.xs, paddingVertical: spacing.md }}
                  >
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                      <AppText variant="caption" color={t.muted} style={[numeric, { flex: 1 }]}>
                        {formatDay(w.date)}
                      </AppText>
                      {w.outfit_id === null ? <AppText variant="caption" color={t.muted}>clothes</AppText> : null}
                    </View>
                    <AppText variant="label" numberOfLines={2}>
                      {w.outfit_name}
                    </AppText>
                    {w.garments.length > 0 ? (
                      <View style={{ flexDirection: 'row', gap: spacing.xxs }}>
                        {w.garments.map((g) => (
                          <GarmentThumb
                            key={g.id}
                            uri={g.image_path}
                            style={{ width: 34, borderWidth: 1, borderColor: t.border }}
                            iconSize={15}
                          />
                        ))}
                      </View>
                    ) : null}
                    {w.note ? (
                      <AppText variant="caption" color={t.muted} numberOfLines={2}>
                        “{w.note}”
                      </AppText>
                    ) : null}
                  </PressableScale>
                </React.Fragment>
              );
            })}
            {error ? <AppText variant="caption" color={t.danger}>{error}</AppText> : null}
            {hasMore ? (
              <Button
                title={loading ? 'Loading…' : 'Load older days'}
                variant="secondary"
                disabled={loading}
                onPress={loadMore}
                style={{ marginTop: spacing.lg }}
              />
            ) : (
              <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.lg }}>
                That is every day on record.
              </AppText>
            )}
          </View>
        )}
      </FadeIn>
    </Screen>
  );
}
