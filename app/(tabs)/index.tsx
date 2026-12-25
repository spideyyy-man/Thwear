import React, { useCallback, useEffect } from 'react';
import { AccessibilityInfo, Alert, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, type Href } from 'expo-router';
import { loadSample } from '../../src/features/sample/device';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, LoadingView, Rule, Screen, SectionHeader } from '../../src/components/ui';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { Logo } from '../../src/components/Logo';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { FadeIn, PressableScale } from '../../src/components/motion';
import { useUndo } from '../../src/components/Undo';
import { LoadError, errorText, useAction, useLoad } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { backupStatus } from '../../src/features/backup/reminder';
import { addDays, formatDay, toDateKey } from '../../src/features/planner/dates';
import { garmentLabel } from '../../src/features/garments/display';
import { launderWorn } from '../../src/features/garments/laundry';
import { packedLabel } from '../../src/features/packing/display';
import { tripReminder } from '../../src/features/packing/reminder';
import { nowIso } from '../../src/services/ids';
import { recoverPhotos } from '../../src/services/recovered-photos';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/** One navigational row: a tinted glyph or a garment's photo, a name over a quiet explanation, and a direction cue. */
function NavRow({
  title,
  subtitle,
  icon,
  photo,
  onPress,
  tone = 'plain',
}: {
  title: string;
  subtitle: string;
  icon: IoniconName;
  /** Shown instead of the glyph. */
  photo?: string | null;
  onPress: () => void;
  /** `alert` marks a row that protects the user's data. */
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
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: alert ? t.warn : t.border,
        borderRadius: radius.lg,
        paddingVertical: spacing.md,
        paddingHorizontal: spacing.lg,
        minHeight: 64,
      }}
    >
      {photo ? <GarmentThumb uri={photo} style={{ width: 48, aspectRatio: 3 / 4, borderRadius: radius.sm }} /> : <View
        style={{
          width: 34,
          height: 34,
          borderRadius: radius.sm,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: alert ? 'transparent' : t.accentSoft,
          borderWidth: alert ? 0 : 1,
          borderColor: t.rule,
        }}
      >
        <Ionicons name={icon} size={17} color={alert ? t.warn : t.accent} accessibilityElementsHidden importantForAccessibility="no" />
      </View>}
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

/** Lines a text button up with the card's edge without making the header taller. */
const IN_HEADER = { marginVertical: -spacing.md, marginRight: -spacing.lg };

const TOOLS = [
  { title: '3D try-on', icon: 'body-outline', href: '/studio' },
  { title: 'Suggest', icon: 'color-wand-outline', href: '/shuffle' },
  { title: 'Laundry', icon: 'water-outline', href: '/laundry' },
  { title: 'Insights', icon: 'bar-chart-outline', href: '/insights' },
  { title: 'Wear history', icon: 'time-outline', href: '/history' },
  { title: 'Packing', icon: 'briefcase-outline', href: '/packing' },
  { title: 'Wishlist', icon: 'gift-outline', href: '/wishlist' },
  { title: 'Declutter', icon: 'leaf-outline', href: '/declutter' },
] as const;

function Tile({ title, icon, onPress }: { title: string; icon: IoniconName; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        minHeight: 56,
        paddingHorizontal: spacing.lg,
        backgroundColor: t.card,
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: radius.lg,
      }}
    >
      <Ionicons name={icon} size={18} color={t.accent} accessibilityElementsHidden importantForAccessibility="no" />
      <AppText variant="label" numberOfLines={2} style={{ flex: 1 }}>{title}</AppText>
    </PressableScale>
  );
}

export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, ingestion, outfits, planner, prefs, packing } = useDb();
  const { busy, run } = useAction();
  const undo = useUndo();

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
    const todayPlan = upcoming.find((p) => p.date === today);
    // The clothes of the day: what was worn, or else what is planned.
    const look = worn[0]
      ? (await planner.withClothes([worn[0]]))[0]!.garments
      : todayPlan ? ((await outfits.getWithGarments(todayPlan.outfit_id))?.garments ?? []) : [];
    // Something owned for a while and not worn lately, to nudge it back into rotation.
    const forgotten = (await garments.unworn(addDays(today, -30), addDays(today, -60))).find((g) => g.available);
    const days = await db.getFirstAsync<{ n: number }>('SELECT (SELECT COUNT(*) FROM outfit_plans) + (SELECT COUNT(*) FROM wear_log) AS n');
    const [dismissed, lastBackup] = await Promise.all([prefs.get('guide_dismissed'), prefs.get('last_backup_at')]);
    return {
      today,
      look,
      plannedDays: days?.n ?? 0,
      guideDismissed: dismissed === 'true',
      lastBackup,
      total,
      imported,
      outfitCount,
      pending,
      recent,
      todayPlan,
      next: upcoming.find((p) => p.date > today),
      wornToday: worn[0],
      lists,
      forgotten,
      retired: (await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM garments WHERE retired_at IS NOT NULL'))?.n ?? 0,
    };
  }, [db, garments, ingestion, outfits, planner, prefs, packing]);
  const { data, error, reload } = useLoad(fetcher);

  // After Android closed the app the user lands here, not where the photo was taken.
  useEffect(() => {
    void recoverPhotos(db).then((count) => {
      if (count === 0) return;
      const one = count === 1;
      Alert.alert(
        one ? 'A photo was saved' : `${count} photos were saved`,
        `The app closed before you could import ${one ? 'it' : 'them'}. Import ${one ? 'it' : 'them'} to keep ${one ? 'it' : 'them'}.`,
        [
          { text: 'Not now', style: 'cancel' },
          { text: one ? 'See photo' : 'See photos', onPress: () => router.push('/ingest') },
        ],
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const steps = [
    { label: 'Add a garment', done: data.total > 0, go: () => router.push('/garment/new') },
    { label: 'Put an outfit together', done: data.outfitCount > 0, go: () => router.push('/outfit/new') },
    { label: 'Plan a day', done: data.plannedDays > 0, go: () => router.push('/plan') },
  ];
  const isEmpty = data.total === 0 && data.imported === 0 && data.retired === 0;
  const showGuide = !data.guideDismissed && steps.some((s) => !s.done);
  const backup = backupStatus(data.lastBackup, new Date(), !isEmpty);
  const trip = tripReminder(data.lists, toDateKey(new Date()));
  const dateline = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  const todayTitle = data.wornToday
    ? `Wearing: ${data.wornToday.outfit_name}`
    : data.todayPlan
      ? `Today: ${data.todayPlan.outfit_name}`
      : 'Nothing planned today';
  const canSuggest = data.total > 0;
  const planned = data.wornToday ? undefined : data.todayPlan;
  const next = data.next ? `Next: ${formatDay(data.next.date)} · ${data.next.outfit_name}` : null;

  const wear = (plan: NonNullable<typeof planned>) =>
    run(async () => {
      await planner.markWorn(data.today, plan.outfit_id, null, nowIso());
      await launderWorn({ prefs, planner, garments }, data.today, data.today, nowIso());
      AccessibilityInfo.announceForAccessibility?.(`Recorded ${plan.outfit_name} as worn today`);
      reload();
    }, 'Could not save');

  return (
    <Screen scroll>
      <View style={{ gap: spacing.xl }}>
        <FadeIn style={{ gap: spacing.md }}>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="eyebrow" color={t.muted} style={numeric}>{dateline}</AppText>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
              <View style={{ flexShrink: 1 }}><Logo /></View>
              {isEmpty ? null : (
                <PressableScale
                  onPress={() => router.push('/search')}
                  accessibilityRole="button"
                  accessibilityLabel="Search your wardrobe"
                  style={{ width: 44, height: 44, borderRadius: radius.pill, borderWidth: 1, borderColor: t.controlBorder, backgroundColor: t.bgElevated, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Ionicons name="search-outline" size={20} color={t.accent} />
                </PressableScale>
              )}
            </View>
          </View>
          <Rule />
        </FadeIn>

        {isEmpty ? (
          <EmptyState
            icon="images-outline"
            title="Your wardrobe is empty"
            message="Import photos of your clothes, or add one garment at a time. Everything stays on this device."
            action={
              <View style={{ gap: spacing.sm }}>
                <Button title="Import photos" onPress={() => router.push('/ingest')} />
                <Button title="Add one garment" variant="secondary" onPress={() => router.push('/garment/new')} />
                <Button
                  title="Try it with sample clothes"
                  variant="secondary"
                  loading={busy}
                  onPress={() => void run(async () => {
                    undo.flush();
                    await loadSample({ db, garments, outfits, planner });
                    reload();
                  }, 'Could not add the sample')}
                />
                <Button title="Restore a backup" variant="ghost" onPress={() => router.push('/profile')} />
              </View>
            }
          />
        ) : (
          <>
            {canSuggest || data.wornToday || data.todayPlan ? (
              <FadeIn index={1}>
                <Card style={{ gap: spacing.md }}>
                  <SectionHeader title={todayTitle} />
                  <OutfitComposition garments={data.look} />
                  {data.wornToday || planned ? null : (
                    <AppText variant="body" color={t.muted}>Get a look from clothes that are ready to wear.</AppText>
                  )}
                  {next ? <AppText variant="caption" color={t.muted}>{next}</AppText> : null}
                  {data.wornToday ? (
                    <Button title="Open the planner" variant="secondary" onPress={() => router.push('/plan')} />
                  ) : planned ? (
                    <View style={{ gap: spacing.xs }}>
                      <Button title="Wear today" loading={busy} onPress={() => void wear(planned)} />
                      <Button title="Change" accessibilityLabel="Change today’s plan" variant="ghost" onPress={() => router.push('/plan')} />
                    </View>
                  ) : (
                    <Button title="Suggest a look" onPress={() => router.push('/shuffle')} />
                  )}
                </Card>
              </FadeIn>
            ) : null}

            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <Button title="Add photos" variant={canSuggest ? 'secondary' : 'primary'} onPress={() => router.push('/ingest')} style={{ flex: 1 }} />
              <Button title="New outfit" variant="secondary" onPress={() => router.push('/outfit/new')} style={{ flex: 1 }} />
            </View>

            {showGuide ? (
              <Card style={{ paddingVertical: spacing.md + 2 }}>
                <SectionHeader
                  title="Getting started"
                  action={<Button title="Hide" variant="ghost" style={IN_HEADER} onPress={() => void prefs.set('guide_dismissed', 'true').then(reload, (e) => Alert.alert('Could not hide', errorText(e)))} />}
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

            {trip ? (
              <NavRow
                title={`Pack for ${trip.list.name}`}
                subtitle={`${trip.when} \u00b7 ${packedLabel(trip.list.packed_count, trip.list.item_count)}`}
                icon="briefcase-outline"
                onPress={() => router.push(`/packing/${trip.list.id}`)}
              />
            ) : null}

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
                <SectionHeader title="Recently added" action={<Button title="Closet" variant="ghost" style={IN_HEADER} onPress={() => router.push('/closet')} />} />
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingTop: spacing.md }}>
                  {data.recent.map((g) => (
                    <Pressable key={g.id} onPress={() => router.push(`/garment/${g.id}`)} accessibilityRole="button" accessibilityLabel={garmentLabel(g)}>
                      <GarmentThumb uri={g.image_path} style={{ width: 88, aspectRatio: 3 / 4 }} />
                    </Pressable>
                  ))}
                </ScrollView>
              </Card>
            ) : null}

            {data.forgotten ? (
              <NavRow
                title={`Rediscover: ${garmentLabel(data.forgotten)}`}
                subtitle={data.forgotten.last_worn ? `Last worn ${formatDay(data.forgotten.last_worn)}` : 'You have not worn this yet'}
                icon="sparkles-outline"
                photo={data.forgotten.image_path}
                onPress={() => router.push(`/garment/${data.forgotten!.id}`)}
              />
            ) : null}

            <SectionHeader title="Tools" />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {TOOLS.map((tool, i) => (
                <FadeIn key={tool.href} index={i} style={{ flexGrow: 1, flexBasis: '45%' }}>
                  <Tile title={tool.title} icon={tool.icon} onPress={() => router.push(tool.href as Href)} />
                </FadeIn>
              ))}
            </View>
          </>
        )}
      </View>
    </Screen>
  );
}
