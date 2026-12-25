import React, { useCallback } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Card, Chip, EmptyState, LoadingView, Screen } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { LoadError, confirmDestructive, useAction, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { nowIso } from '../src/services/ids';
import { garmentLabel } from '../src/features/garments/display';
import { formatIsoDate } from '../src/features/garments/money';
import { addDays, toDateKey } from '../src/features/planner/dates';
import type { Garment, RetireReason } from '../src/features/garments/types';

export default function DeclutterScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  const { run } = useAction();
  const { bottom } = useSafeAreaInsets();

  const fetcher = useCallback(async () => {
    const today = toDateKey(new Date());
    // "Keep" silences a piece for six months.
    return garments.unworn(addDays(today, -90), addDays(today, -365), addDays(today, -180));
  }, [garments]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const change = (action: () => Promise<unknown>) =>
    void run(async () => {
      await action();
      reload();
    }, 'Could not save');
  const retire = (g: Garment, reason: RetireReason) =>
    confirmDestructive(`Mark as ${reason.toLowerCase()}`, `${garmentLabel(g)} leaves your closet. Its history is kept.`, reason, () =>
      change(() => garments.retire(g.id, reason, nowIso())),
    );

  if (data.length === 0) {
    return (
      <Screen>
        <EmptyState icon="sparkles-outline" title="Nothing to review" message="Clothes not worn for a year, or never worn after three months, show up here." />
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      <FlatList
        data={data}
        keyExtractor={(g) => g.id}
        initialNumToRender={6}
        windowSize={5}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl + bottom, gap: spacing.md }}
        ListHeaderComponent={
          <AppText variant="caption" color={t.muted}>
            {data.length} to review: not worn for a year, or never worn after three months.
          </AppText>
        }
        renderItem={({ item: g }) => (
          <Card style={{ gap: spacing.md }}>
            <Pressable
              onPress={() => router.push(`/garment/${g.id}`)}
              accessibilityRole="button"
              style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
            >
              <GarmentThumb uri={g.image_path} style={{ width: 64 }} />
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <AppText variant="heading">{garmentLabel(g)}</AppText>
                <AppText variant="caption" color={t.muted}>
                  {g.last_worn ? `Last worn ${formatIsoDate(g.last_worn)}` : 'Never worn'}
                </AppText>
              </View>
            </Pressable>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              <Chip label="Keep for 6 months" accessibilityLabel={`Keep ${garmentLabel(g)} for 6 months`} onPress={() => change(() => garments.setAttributes(g.id, { kept_at: toDateKey(new Date()) }))} />
              <Chip label="Donate" accessibilityLabel={`Donate ${garmentLabel(g)}`} onPress={() => retire(g, 'Donated')} />
              <Chip label="Sell" accessibilityLabel={`Sell ${garmentLabel(g)}`} onPress={() => retire(g, 'Sold')} />
              <Chip label="Discard" accessibilityLabel={`Discard ${garmentLabel(g)}`} onPress={() => retire(g, 'Discarded')} />
            </View>
          </Card>
        )}
      />
    </Screen>
  );
}
