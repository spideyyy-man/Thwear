import React, { useCallback } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, LoadingView, Rule, Screen, SectionHeader, StatTile } from '../../src/components/ui';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { Logo } from '../../src/components/Logo';
import { FadeIn, PressableScale } from '../../src/components/motion';
import { LoadError, errorText, useLoad } from '../../src/components/screen-helpers';
import { numeric, spacing, useTheme } from '../../src/theme';
import { backupStatus } from '../../src/features/backup/reminder';
import { formatDay, toDateKey } from '../../src/features/planner/dates';
import { garmentLabel } from '../../src/features/garments/display';
import { packedLabel } from '../../src/features/packing/display';
import { tripReminder } from '../../src/features/packing/reminder';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/** One navigational row: a tinted glyph, a name over a quiet explanation, and a direction cue. */
function NavRow({
  title,
  subtitle,
  icon,
  onPress,
  tone = 'plain',
}: {
  title: string;
  subtitle: string;
  icon: IoniconName;
  onPress: () => void;
  /** `alert` lifts a row that protects the user's data above ordinary navigation. */
  tone?: 'plain' | 'alert';
}) {
  const t = useTheme();
  const alert = tone === 'alert';
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${subtitle}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        backgroundColor: alert ? t.accentSoft : t.card,
        borderWidth: 1,
        borderColor: alert ? t.accent : t.border,
        borderRadius: 8,
        paddingVertical: spacing.md,
        paddingHorizontal: spacing.lg,
        minHeight: 64,
      }}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 4,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: alert ? 'transparent' : t.accentSoft,
          borderWidth: alert ? 0 : 1,
          borderColor: t.rule,
        }}
      >
        <Ionicons name={icon} size={17} color={t.accent} accessibilityElementsHidden importantForAccessibility="no" />
      </View>
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <AppText variant="label" numberOfLines={2}>
          {title}
        </AppText>
        <AppText variant="caption" color={t.muted} numberOfLines={2}>
          {subtitle}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={t.muted} accessibilityElementsHidden importantForAccessibility="no" />
    </PressableScale>
  );
}

export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, ingestion, outfits, planner, prefs, packing } = useDb();

  const fetcher = useCallback(async () => {
    const today = toDateKey(new Date());
    const [total, imported, outfitCount, pending, recent, upcoming, worn, lists] = await Promise.all([
      garments.count(),
      ingestion.count(),
      outfits.count(),
      ingestion.countWithoutGarment(),
      garments.list(8, 0),
      planner.upcoming(today, 4),
      planner.wornBetween(today, today),
      packing.list(),
    ]);
    const days = await db.getFirstAsync<{ n: number }>('SELECT (SELECT COUNT(*) FROM outfit_plans) + (SELECT COUNT(*) FROM wear_log) AS n');
    const [dismissed, lastBackup] = await Promise.all([prefs.get('guide_dismissed'), prefs.get('last_backup_at')]);
    return {
      plannedDays: days?.n ?? 0,
      guideDismissed: dismissed === 'true',
      lastBackup,
      total,
      imported,
      outfitCount,
      pending,
      recent,
      todayPlan: upcoming.find((p) => p.date === today),
      next: upcoming.find((p) => p.date > today),
      wornToday: worn[0],
      lists,
    };
  }, [db, garments, ingestion, outfits, planner, prefs, packing]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const steps = [
    { label: 'Add a garment', done: data.total > 0, go: () => router.push('/garment/new') },
    { label: 'Put an outfit together', done: data.outfitCount > 0, go: () => router.push('/outfit/new') },
    { label: 'Plan a day', done: data.plannedDays > 0, go: () => router.push('/plan') },
  ];
  const isEmpty = data.total === 0 && data.imported === 0;
  // The empty state already leads with the same first steps, so showing both buries the main action.
  const showGuide = !isEmpty && !data.guideDismissed && steps.some((s) => !s.done);
  const backup = backupStatus(data.lastBackup, new Date(), !isEmpty);
  const trip = tripReminder(data.lists, toDateKey(new Date()));
  const dateline = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const todayTitle = data.wornToday
    ? `Wearing: ${data.wornToday.outfit_name}`
    : data.todayPlan
      ? `Today: ${data.todayPlan.outfit_name}`
      : 'Nothing planned today';
  const todaySubtitle = data.next ? `Next: ${formatDay(data.next.date)} Â· ${data.next.outfit_name}` : 'Open the planner';

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.xl }}>
        <View style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md }}>
            <Logo />
            <AppText variant="eyebrow" color={t.muted} style={[numeric, { paddingTop: spacing.sm }]} numberOfLines={1}>
              {dateline}
            </AppText>
          </View>
          <Rule />
        </View>

        {showGuide ? (
          <Card style={{ paddingVertical: spacing.md + 2 }}>
            <SectionHeader
              title="Getting started"
              action={<Button title="Hide" variant="ghost" onPress={() => void prefs.set('guide_dismissed', 'true').then(reload, (e) => Alert.alert('Could not hide', errorText(e)))} />}
            />
            <View style={{ marginTop: spacing.xs }}>
              {steps.map((s, i) => (
                <React.Fragment key={s.label}>
                  {i > 0 ? <Rule /> : null}
                  <Pressable
                    onPress={s.go}
                    accessibilityRole="button"
                    accessibilityLabel={`Step ${i + 1}: ${s.label}${s.done ? ', done' : ''}`}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}
                  >
                    <Ionicons name={s.done ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={s.done ? t.success : t.muted} />
                    <AppText variant="body" color={s.done ? t.muted : t.text} style={{ flex: 1 }}>
                      {s.label}
                    </AppText>
                    <Ionicons name="chevron-forward" size={15} color={t.faint} />
                  </Pressable>
                </React.Fragment>
              ))}
            </View>
          </Card>
        ) : null}

        {backup.due ? (
          <NavRow tone="alert" title={backup.label} subtitle="Your wardrobe exists only on this phone. Back it up." icon="shield-checkmark-outline" onPress={() => router.push('/profile')} />
        ) : null}

        {isEmpty ? (
          <EmptyState
            icon="images-outline"
            title="Your wardrobe is empty"
            message="Import photos of your clothes, or add one garment at a time. Everything stays on this device."
            action={
              <View style={{ gap: spacing.sm }}>
                <Button title="Import photos" onPress={() => router.push('/ingest')} />
                <Button title="Add one garment" variant="secondary" onPress={() => router.push('/garment/new')} />
                <Button title="Restore a backup" variant="ghost" onPress={() => router.push('/profile')} />
              </View>
            }
          />
        ) : (
          <>
            <NavRow title={todayTitle} subtitle={todaySubtitle} icon="calendar-outline" onPress={() => router.push('/plan')} />

            {trip ? (
              <NavRow
                title={`Pack for ${trip.list.name}`}
                subtitle={`${trip.when} \u00b7 ${packedLabel(trip.list.packed_count, trip.list.item_count)}`}
                icon="briefcase-outline"
                onPress={() => router.push(`/packing/${trip.list.id}`)}
              />
            ) : null}

            <NavRow title="Search" subtitle="Find a garment, an outfit, a colour or a brand" icon="search-outline" onPress={() => router.push('/search')} />

            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <StatTile value={data.total} label="Garments" />
              <StatTile value={data.outfitCount} label="Outfits" />
            </View>

            {data.pending > 0 ? (
              <NavRow
                title="Finish adding your photos"
                subtitle={`${data.pending} imported photo${data.pending === 1 ? '' : 's'} not in your closet yet.`}
                icon="images-outline"
                onPress={() => router.push('/ingest/queue')}
              />
            ) : null}

            {data.recent.length > 0 ? (
              <Card style={{ paddingBottom: spacing.md }}>
                <SectionHeader title="Recently added" action={<Button title="Closet" variant="ghost" onPress={() => router.push('/closet')} />} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingTop: spacing.md }}>
                  {data.recent.map((g) => (
                    <Pressable key={g.id} onPress={() => router.push(`/garment/${g.id}`)} accessibilityRole="button" accessibilityLabel={garmentLabel(g)}>
                      <GarmentThumb uri={g.image_path} style={{ width: 88 }} />
                    </Pressable>
                  ))}
                </ScrollView>
              </Card>
            ) : null}

            <NavRow title="Insights" subtitle="What you own and what you actually wear" icon="bar-chart-outline" onPress={() => router.push('/insights')} />

            <NavRow title="Wear history" subtitle="Every day you have recorded, with what you wore" icon="time-outline" onPress={() => router.push('/history')} />

            <NavRow title="Packing" subtitle="Clothes to take on a trip, ticked off as you pack" icon="briefcase-outline" onPress={() => router.push('/packing')} />

            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <Button title="Add photos" onPress={() => router.push('/ingest')} style={{ flex: 1 }} />
              <Button title="New outfit" variant="secondary" onPress={() => router.push('/outfit/new')} style={{ flex: 1 }} />
            </View>
          </>
        )}
      </FadeIn>
    </Screen>
  );
}
