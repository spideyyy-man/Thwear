import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, EmptyState, Rule, Screen, ScreenHeader, SectionHeader, Skeleton } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { FadeIn, PressableScale } from '../src/components/motion';
import { LoadError, errorText, useLoad } from '../src/components/screen-helpers';
import { numeric, spacing, useTheme } from '../src/theme';
import { formatDay, fromDateKey } from '../src/features/planner/dates';
import type { WearEntry } from '../src/features/planner/repository';

/** Days per page; the list adds one more so it can tell whether older days exist. */
const PAGE = 20;

function monthKey(date: string): string {
  return date.slice(0, 7);
}

function monthLabel(key: string): string {
  return fromDateKey(`${key}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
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
  const [extra, setExtra] = useState<WearEntry[]>([]);
  const [more, setMore] = useState<'idle' | 'busy' | 'done'>('idle');
  const [moreError, setMoreError] = useState<string | null>(null);

  const fetcher = useCallback(() => planner.historyPage(PAGE + 1, 0), [planner]);
  const { data, error, reload } = useLoad(fetcher, { onResume: false }); // a reload would drop the older pages already opened

  // A fresh first page (on focus) replaces any pages loaded after it.
  useEffect(() => {
    setExtra([]);
    setMore('idle');
    setMoreError(null);
  }, [data]);

  const first = data ? data.slice(0, PAGE) : [];
  const rows = [...first, ...extra];
  const hasMore = more !== 'done' && ((data?.length ?? 0) > PAGE || extra.length > 0);

  const loadMore = () => {
    setMore('busy');
    setMoreError(null);
    planner.historyPage(PAGE + 1, PAGE + extra.length).then(
      (page) => {
        setExtra((prev) => [...prev, ...page.slice(0, PAGE)]);
        setMore(page.length > PAGE ? 'idle' : 'done');
      },
      (e) => {
        setMoreError(errorText(e));
        setMore('idle');
      },
    );
  };

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;

  const empty = data != null && data.length === 0;

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.lg }}>
        <ScreenHeader
          rule
          title="Wear history"
          subtitle={empty ? 'Every day you wear something, it is recorded here' : 'Every day you have recorded, newest first'}
        />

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
            action={<Button title="Open Plan" variant="secondary" onPress={() => router.push('/plan')} />}
          />
        ) : (
          <View>
            {rows.map((w, i) => {
              const firstOfMonth = i === 0 || monthKey(rows[i - 1]!.date) !== monthKey(w.date);
              return (
                <React.Fragment key={w.id}>
                  {firstOfMonth ? (
                    <View style={{ paddingTop: i === 0 ? 0 : spacing.lg }}>
                      <SectionHeader title={monthLabel(monthKey(w.date))} />
                      <Rule />
                    </View>
                  ) : (
                    <Rule />
                  )}
                  <PressableScale
                    onPress={() => router.push({ pathname: '/plan', params: { date: w.date } })}
                    accessibilityRole="button"
                    accessibilityLabel={`${formatDay(w.date)}, ${w.outfit_name}`}
                    style={{ gap: spacing.xs, paddingVertical: spacing.md }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }}>
                      <AppText variant="caption" color={t.muted} style={[numeric, { width: 76 }]}>
                        {formatDay(w.date)}
                      </AppText>
                      <AppText variant="label" numberOfLines={2} style={{ flex: 1 }}>
                        {w.outfit_name}
                      </AppText>
                      {w.outfit_id === null ? <AppText variant="caption" color={t.muted}>clothes</AppText> : null}
                    </View>
                    {w.garments.length > 0 ? (
                      <View style={{ flexDirection: 'row', gap: spacing.xxs, paddingLeft: 76 }}>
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
                      <AppText variant="caption" color={t.muted} style={{ paddingLeft: 76 }} numberOfLines={2}>
                        “{w.note}”
                      </AppText>
                    ) : null}
                  </PressableScale>
                </React.Fragment>
              );
            })}
            {moreError ? <AppText variant="caption" color={t.danger}>{moreError}</AppText> : null}
            {hasMore ? (
              <Button
                title={more === 'busy' ? 'Loading…' : 'Load older days'}
                variant="secondary"
                disabled={more === 'busy'}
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
