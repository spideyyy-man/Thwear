import React, { useCallback } from 'react';
import { Pressable, Share, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, LoadingView, Rule, Screen, SectionHeader, StatTile } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { Grow } from '../src/components/motion';
import { LoadError, useLoad } from '../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../src/theme';
import { loadInsights } from '../src/features/insights/repository';
import { garmentLabel } from '../src/features/garments/display';
import { formatMoney } from '../src/features/garments/money';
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
    <Card style={{ paddingVertical: spacing.lg }}>
      <SectionHeader title={title} />
      <Rule style={{ marginTop: spacing.sm }} />
      {items.length === 0 ? <AppText variant="body" color={t.muted} style={{ marginTop: spacing.sm }}>{empty}</AppText> : null}
      {items.map((g, i) => (
        <React.Fragment key={g.id}>
          {i > 0 ? <Rule /> : null}
          <Pressable onPress={() => router.push(`/garment/${g.id}`)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm }}>
            <GarmentThumb uri={g.image_path} style={{ width: 46 }} iconSize={18} />
            <AppText variant="body" numberOfLines={1} style={{ flex: 1 }}>{garmentLabel(g)}</AppText>
            {g.wears != null ? <AppText variant="label" color={t.muted} style={numeric}>{g.wears}×</AppText> : null}
          </Pressable>
        </React.Fragment>
      ))}
    </Card>
  );

  const bars = (title: string, rows: { label: string; n: number }[]) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return (
      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title={title} />
        <Rule style={{ marginTop: spacing.sm }} />
        {rows.length === 0 ? <AppText variant="body" color={t.muted} style={{ marginTop: spacing.sm }}>Nothing recorded yet.</AppText> : null}
        {rows.map((r) => (
          <View key={r.label} accessible accessibilityLabel={`${r.label}: ${r.n}`} style={{ gap: spacing.xs, marginTop: spacing.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
              <AppText variant="body" style={{ flex: 1 }} numberOfLines={1}>{r.label}</AppText>
              <AppText variant="label" color={t.muted} style={numeric}>{r.n}</AppText>
            </View>
            <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: t.border, overflow: 'hidden' }}>
              <Grow to={r.n / max} color={t.accent} />
            </View>
          </View>
        ))}
      </Card>
    );
  };

  // Counts only: no prices, names or photos leave the app unless the person shares them elsewhere.
  const share = () =>
    void Share.share({
      message: `My wardrobe: ${stats.garments} garments, ${stats.outfits} outfits, ${stats.wornRecently} pieces worn in the last 90 days, ${stats.neverWorn} never worn.`,
    }).catch(() => {});

  const wornShare = stats.wornRecently / stats.garments;
  const noWear = 'Mark an outfit as worn on the Plan tab to see this.';
  return (
    <Screen scroll>
      <View style={{ gap: spacing.sm }}>
        <AppText variant="lede" color={t.muted}>What you own, and what you actually wear.</AppText>
      </View>
      <Card style={{ gap: spacing.sm }}>
        <View accessible>
          <AppText variant="display" style={numeric}>{Math.round(wornShare * 100)}%</AppText>
          <AppText variant="body" color={t.muted}>of your closet worn in 90 days</AppText>
        </View>
        <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: t.border, overflow: 'hidden' }}>
          <Grow to={wornShare} color={t.accent} />
        </View>
      </Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
        <StatTile value={stats.garments} label="Garments" />
        <StatTile value={stats.streak} label="Day streak" />
        <StatTile value={stats.daysThisMonth} label="Days worn this month" />
      </View>
      {bars('Categories', categories.map((c) => ({ label: prettyName(c.parent_category ?? 'uncategorised'), n: c.n })))}
      {bars('Colours', stats.colors.map((c) => ({ label: c.color, n: c.n })))}
      {stats.brands.length > 0 ? bars('Brands', stats.brands.map((b) => ({ label: b.brand, n: b.n }))) : null}
      {list('Most worn', stats.mostWorn, noWear)}
      {list('Least worn', stats.leastWorn, noWear)}
      {list(`Never worn · ${stats.neverWorn}`, stats.neverWornSample, 'Everything has been worn at least once.')}
      {stats.costPerWear.length > 0 ? (
        <Card style={{ paddingVertical: spacing.lg }}>
          <SectionHeader title="Cost per wear" />
          <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.xs }}>What each garment works out to for every time you have worn it. Highest first.</AppText>
          <Rule style={{ marginTop: spacing.sm }} />
          {stats.costPerWear.map((g, i) => (
            <React.Fragment key={g.id}>
              {i > 0 ? <Rule /> : null}
              <Pressable
                onPress={() => router.push(`/garment/${g.id}`)}
                accessibilityRole="button"
                accessibilityLabel={`${garmentLabel(g)}: ${formatMoney(g.perWearCents, g.purchase_currency)} each time, worn ${g.wears} times`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm }}
              >
                <GarmentThumb uri={g.image_path} style={{ width: 46 }} iconSize={18} />
                <View style={{ flex: 1, gap: 1 }}>
                  <AppText variant="body" numberOfLines={1}>{garmentLabel(g)}</AppText>
                  <AppText variant="caption" color={t.muted} style={numeric}>{g.wears}× worn</AppText>
                </View>
                <AppText variant="label" style={numeric}>{formatMoney(g.perWearCents, g.purchase_currency)}</AppText>
              </Pressable>
            </React.Fragment>
          ))}
        </Card>
      ) : null}
      {stats.spend.length > 0 ? (
        <Card style={{ paddingVertical: spacing.lg }}>
          <SectionHeader title="Closet value" />
          <Rule style={{ marginTop: spacing.sm }} />
          {stats.spend.map((s) => (
            <View key={s.currency || 'none'} style={{ gap: spacing.xxs, marginTop: spacing.md }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
                <AppText variant="caption" color={t.muted}>{s.currency || 'No currency'}</AppText>
                <AppText variant="heading" style={numeric}>{formatMoney(s.spentCents, s.currency || null)}</AppText>
              </View>
              <AppText variant="caption" color={t.muted}>
                {s.neverWornCount > 0
                  ? `${formatMoney(s.unusedCents, s.currency || null)} unworn across ${s.neverWornCount} garment${s.neverWornCount === 1 ? '' : 's'}`
                  : 'Every priced garment has been worn.'}
              </AppText>
            </View>
          ))}
        </Card>
      ) : null}
      {stats.spendByYear.length > 0 ? (
        <Card style={{ paddingVertical: spacing.lg }}>
          <SectionHeader title="Spent by year" />
          <Rule style={{ marginTop: spacing.sm }} />
          {stats.spendByYear.map((s) => (
            <View key={`${s.year}-${s.currency}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, marginTop: spacing.md }}>
              <AppText variant="body">{s.year}</AppText>
              <AppText variant="label" style={numeric}>{formatMoney(s.cents, s.currency || null)}</AppText>
            </View>
          ))}
        </Card>
      ) : null}
      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="Recently worn" />
        <Rule style={{ marginTop: spacing.sm }} />
        {history.length === 0 ? <AppText variant="body" color={t.muted} style={{ marginTop: spacing.sm }}>{noWear}</AppText> : null}
        {history.map((w, i) => (
          <React.Fragment key={w.id}>
            {i > 0 ? <Rule /> : null}
            <AppText variant="body" style={{ marginTop: spacing.sm, ...numeric }}>{formatDay(w.date)} · {w.outfit_name}</AppText>
          </React.Fragment>
        ))}
      </Card>
      <Button title="Share summary" variant="secondary" onPress={share} />
    </Screen>
  );
}
