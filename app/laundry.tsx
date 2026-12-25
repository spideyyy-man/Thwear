import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, EmptyState, LoadingView, Screen, SectionHeader } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { useUndo } from '../src/components/Undo';
import { LoadError, useAction, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { nowIso } from '../src/services/ids';
import { garmentLabel, laundryAgeDays, repairWait } from '../src/features/garments/display';

export default function LaundryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  const undo = useUndo();
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, run } = useAction();
  const fetcher = useCallback(async () => {
    const [washing, mending] = await Promise.all([garments.query({ laundryOnly: true, limit: -1 }), garments.mending()]);
    return { washing, mending };
  }, [garments]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const { washing, mending } = data;
  const chosen = washing.filter((g) => picked.includes(g.id));
  const markClean = (clean: typeof washing) =>
    void run(async () => {
      await garments.setAvailableMany(clean.map((g) => g.id), true, nowIso());
      undo.offer({
        message: clean.length === 1 ? `${garmentLabel(clean[0]!)} is clean` : `${clean.length} garments are clean`,
        undo: async () => {
          for (const g of clean) await garments.setLaundryMany([g.id], nowIso(), g.laundry_since ?? undefined);
        },
      });
      setPicked([]);
      reload();
    }, 'Could not update the laundry');
  const markFixed = (g: (typeof mending)[number]) =>
    void run(async () => {
      await garments.setRepair(g.id, null, nowIso());
      undo.offer({
        message: `${garmentLabel(g)} is fixed`,
        undo: () => garments.setRepair(g.id, { note: g.repair, since: g.repair_since ?? nowIso() }, nowIso()),
      });
      reload();
    }, 'Could not update the mending list');

  if (washing.length === 0 && mending.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon="water-outline"
          title="Nothing in the wash"
          message="Clothes in laundry, and clothes that need a repair, are listed here."
          action={<Button title="Open closet" onPress={() => router.dismissTo('/closet')} />}
        />
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      footer={
        washing.length > 0 ? (
          <Button
            title={chosen.length ? `Mark ${chosen.length} clean` : 'Mark all clean'}
            loading={busy}
            onPress={() => markClean(chosen.length ? chosen : washing)}
          />
        ) : undefined
      }
    >
      {washing.length > 0 ? (
        <View style={{ gap: spacing.md }}>
          <SectionHeader title="In the wash" />
          <AppText variant="caption" color={t.muted}>Tap the clothes that are clean again.</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {washing.map((g) => {
              const days = laundryAgeDays(g.laundry_since);
              return (
                <Chip
                  key={g.id}
                  label={days ? `${garmentLabel(g)} · ${days}d` : garmentLabel(g)}
                  selected={picked.includes(g.id)}
                  onPress={() => setPicked((v) => (v.includes(g.id) ? v.filter((x) => x !== g.id) : [...v, g.id]))}
                />
              );
            })}
          </View>
        </View>
      ) : null}

      {mending.length > 0 ? (
        <View style={{ gap: spacing.md }}>
          <SectionHeader title="Mending" />
          {mending.map((g) => (
            <Card key={g.id} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
              <Pressable
                onPress={() => router.push(`/garment/${g.id}`)}
                accessibilityRole="button"
                style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md }}
              >
                <GarmentThumb uri={g.image_path} style={{ width: 56 }} />
                <View style={{ flex: 1, gap: spacing.xxs }}>
                  <AppText variant="label">{garmentLabel(g)}</AppText>
                  <AppText variant="caption">{g.repair}</AppText>
                  <AppText variant="caption" color={t.muted}>{repairWait(g.repair_since)}</AppText>
                </View>
              </Pressable>
              <Button title="Fixed" accessibilityLabel={`Mark ${garmentLabel(g)} as fixed`} variant="secondary" disabled={busy} onPress={() => markFixed(g)} />
            </Card>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}
