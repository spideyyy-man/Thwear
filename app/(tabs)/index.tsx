import React, { useCallback } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, LoadingView, Screen, SectionHeader, StatTile } from '../../src/components/ui';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { Logo } from '../../src/components/Logo';
import { FadeIn, PressableScale } from '../../src/components/motion';
import { LoadError, useLoad } from '../../src/components/screen-helpers';
import { spacing, useTheme } from '../../src/theme';
import { backupStatus } from '../../src/features/backup/reminder';
import { formatDay, toDateKey } from '../../src/features/planner/dates';
import { garmentLabel } from '../../src/features/garments/display';

export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, ingestion, outfits, planner, prefs } = useDb();

  const fetcher = useCallback(async () => {
    const today = toDateKey(new Date());
    const [total, imported, outfitCount, pending, recent, upcoming, worn] = await Promise.all([
      garments.count(),
      ingestion.count(),
      outfits.count(),
      ingestion.countWithoutGarment(),
      garments.list(8, 0),
      planner.upcoming(today, 4),
      planner.wornBetween(today, today),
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
    };
  }, [db, garments, ingestion, outfits, planner, prefs]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const link = (title: string, subtitle: string, icon: React.ComponentProps<typeof Ionicons>['name'], onPress: () => void) => (
    <PressableScale onPress={onPress} accessibilityRole="button">
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <Ionicons name={icon} size={22} color={t.accent} />
        <View style={{ flex: 1 }}>
          <AppText variant="label">{title}</AppText>
          <AppText variant="caption" color={t.muted}>{subtitle}</AppText>
        </View>
        <Ionicons name="chevron-forward" size={18} color={t.muted} />
      </Card>
    </PressableScale>
  );

  const steps = [
    { label: 'Add a garment', done: data.total > 0, go: () => router.push('/garment/new') },
    { label: 'Put an outfit together', done: data.outfitCount > 0, go: () => router.push('/outfit/new') },
    { label: 'Plan a day', done: data.plannedDays > 0, go: () => router.push('/plan') },
  ];
  const showGuide = !data.guideDismissed && steps.some((s) => !s.done);
  const backup = backupStatus(data.lastBackup, new Date(), data.total + data.imported > 0);

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.lg }}>
        <Logo />

        {showGuide ? (
          <Card style={{ gap: spacing.sm }}>
            <SectionHeader
              title="Getting started"
              action={<Button title="Hide" variant="ghost" onPress={() => void prefs.set('guide_dismissed', 'true').then(reload, (e) => Alert.alert('Could not hide', String(e)))} />}
            />
            {steps.map((s, i) => (
              <Pressable
                key={s.label}
                onPress={s.go}
                accessibilityRole="button"
                accessibilityLabel={`Step ${i + 1}: ${s.label}${s.done ? ', done' : ''}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}
              >
                <Ionicons name={s.done ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={s.done ? t.success : t.muted} />
                <AppText variant="body" color={s.done ? t.muted : t.text} style={{ flex: 1 }}>{s.label}</AppText>
                <Ionicons name="chevron-forward" size={16} color={t.muted} />
              </Pressable>
            ))}
          </Card>
        ) : null}

        {backup.due ? link(backup.label, 'Your wardrobe exists only on this phone. Back it up.', 'shield-checkmark-outline', () => router.push('/profile')) : null}

        {data.total === 0 && data.imported === 0 ? (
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
            {link(
              data.wornToday ? `Wearing: ${data.wornToday.outfit_name}` : data.todayPlan ? `Today: ${data.todayPlan.outfit_name}` : 'Nothing planned today',
              data.next ? `Next: ${formatDay(data.next.date)} · ${data.next.outfit_name}` : 'Open the planner',
              'calendar-outline',
              () => router.push('/plan'),
            )}

            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <StatTile value={data.total} label="Garments" />
              <StatTile value={data.outfitCount} label="Outfits" />
            </View>

            {data.pending > 0
              ? link(
                  'Finish adding your photos',
                  `${data.pending} imported photo${data.pending === 1 ? '' : 's'} not in your closet yet.`,
                  'images-outline',
                  () => router.push('/ingest/history'),
                )
              : null}

            {data.recent.length > 0 ? (
              <Card>
                <SectionHeader title="Recently added" action={<Button title="Closet" variant="ghost" onPress={() => router.push('/closet')} />} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, marginTop: spacing.md }}>
                  {data.recent.map((g) => (
                    <Pressable key={g.id} onPress={() => router.push(`/garment/${g.id}`)} accessibilityRole="button" accessibilityLabel={garmentLabel(g)}>
                      <GarmentThumb uri={g.image_path} style={{ width: 88 }} />
                    </Pressable>
                  ))}
                </ScrollView>
              </Card>
            ) : null}

            {link('Insights', 'What you own and what you actually wear', 'bar-chart-outline', () => router.push('/insights'))}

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
