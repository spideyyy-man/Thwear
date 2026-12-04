import React, { useCallback } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, LoadingView, Screen, SectionHeader, StatTile } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { LoadError, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { loadInsights } from '../src/features/insights/repository';
import { garmentLabel } from '../src/features/garments/display';
import { formatDay } from '../src/features/planner/dates';
import { prettyName } from '../src/taxonomy/taxonomy';
import type { Garment } from '../src/features/garments/types';

export default function InsightsScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, planner } = useDb();
  const fetcher = useCallback(async () => {
    const [stats, categories, history] = await Promise.all([loadInsights(db), garments.countByMacro(), planner.history(5)]);
    return { stats, categories, history };
  }, [db, garments, planner]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;
  const { stats, categories, history } = data;
  if (stats.garments === 0) {
    return (
      <Screen>
        <EmptyState
          icon="bar-chart-outline"
          title="Nothing to measure yet"
          message="Add garments to see categories and colours. Mark outfits as worn to see what you use most."
          action={<Button title="Add a garment" onPress={() => router.push('/garment/new')} />}
        />
      </Screen>
    );
  }

  const list = (title: string, items: (Garment & { wears?: number })[], empty: string) => (
    <Card style={{ gap: spacing.sm }}>
      <SectionHeader title={title} />
      {items.length === 0 ? <AppText variant="body" color={t.muted}>{empty}</AppText> : null}
      {items.map((g) => (
        <Pressable key={g.id} onPress={() => router.push(`/garment/${g.id}`)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <GarmentThumb uri={g.image_path} style={{ width: 48 }} iconSize={18} />
          <AppText variant="body" numberOfLines={1} style={{ flex: 1 }}>{garmentLabel(g)}</AppText>
          {g.wears != null ? <AppText variant="label" color={t.muted}>{g.wears}×</AppText> : null}
        </Pressable>
      ))}
    </Card>
  );

  const bars = (title: string, rows: { label: string; n: number }[]) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return (
      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title={title} />
        {rows.length === 0 ? <AppText variant="body" color={t.muted}>Nothing recorded yet.</AppText> : null}
        {rows.map((r) => (
          <View key={r.label} accessible accessibilityLabel={`${r.label}: ${r.n}`} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText variant="body">{r.label}</AppText>
              <AppText variant="label" color={t.muted}>{r.n}</AppText>
            </View>
            <View style={{ height: 6, borderRadius: 3, backgroundColor: t.bgElevated, overflow: 'hidden' }}>
              <View style={{ height: 6, backgroundColor: t.accent, width: `${(r.n / max) * 100}%` }} />
            </View>
          </View>
        ))}
      </Card>
    );
  };

  const noWear = 'Mark an outfit as worn on the Plan tab to see this.';
  return (
    <Screen scroll>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <StatTile value={stats.garments} label="Garments" />
        <StatTile value={stats.available} label="Available" />
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <StatTile value={stats.outfits} label="Outfits" />
        <StatTile value={stats.daysWorn} label="Days recorded" />
      </View>
      {list('Most worn', stats.mostWorn, noWear)}
      {list('Least worn', stats.leastWorn, noWear)}
      {list(`Never worn · ${stats.neverWorn}`, stats.neverWornSample, 'Everything has been worn at least once.')}
      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title="Recently worn" />
        {history.length === 0 ? <AppText variant="body" color={t.muted}>{noWear}</AppText> : null}
        {history.map((w) => (
          <AppText key={w.id} variant="body">{formatDay(w.date)} · {w.outfit_name}</AppText>
        ))}
      </Card>
      {bars('Categories', categories.map((c) => ({ label: prettyName(c.parent_category ?? 'uncategorised'), n: c.n })))}
      {bars('Colours', stats.colors.map((c) => ({ label: c.color, n: c.n })))}
    </Screen>
  );
}
