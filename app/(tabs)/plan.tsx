import React, { useEffect, useCallback, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, LoadingView, Rule, Screen, ScreenHeader, SectionHeader, TextField } from '../../src/components/ui';
import { GarmentPicker } from '../../src/components/GarmentPicker';
import { LoadError, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { PressableScale } from '../../src/components/motion';
import { useReducedMotion } from '../../src/components/ui';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { addDays, formatDay, fromDateKey, toDateKey, weekOf } from '../../src/features/planner/dates';
import type { Garment } from '../../src/features/garments/types';
import { nowIso } from '../../src/services/ids';
import { launderWorn } from '../../src/features/garments/laundry';

export default function PlanScreen() {
  const t = useTheme();
  const router = useRouter();
  const { planner, outfits, garments, prefs } = useDb();
  const [today, setToday] = useState(() => toDateKey(new Date()));
  const params = useLocalSearchParams<{ date?: string }>();
  // A day can be opened from wear history; anything malformed falls back to today rather than blank.
  const [day, setDay] = useState(() => {
    const wanted = typeof params.date === 'string' ? params.date : null;
    return wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted) ? wanted : toDateKey(new Date());
  });
  const [choosing, setChoosing] = useState<'plan' | 'worn' | 'adhoc' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Clothes logged without a saved outfit: the picker's own selection + note, loaded on first use.
  const [picks, setPicks] = useState<string[]>([]);
  const [adHocNote, setAdHocNote] = useState('');
  const [allGarments, setAllGarments] = useState<Garment[] | null>(null);
  const { busy, run } = useAction();
  const reducedMotion = useReducedMotion();
  const week = weekOf(day);
  const from = week[0]!;
  const to = week[6]!;

  // The tab stays mounted, so a day opened from history arrives as a changed parameter.
  useEffect(() => {
    if (typeof params.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) setDay(params.date);
  }, [params.date]);

  const fetcher = useCallback(async () => {
    const now = toDateKey(new Date());
    setToday(now);
    const [plans, wears, all, history] = await Promise.all([
      planner.plansBetween(from, to),
      planner.wornBetween(from, to),
      outfits.list(),
      planner.history(10),
    ]);
    return { plans, wears, all, history };
  }, [planner, outfits, from, to]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const plan = data.plans.find((p) => p.date === day);
  const wear = data.wears.find((w) => w.date === day);
  const past = day <= today;

  function select(next: string) {
    setDay(next);
    setNote(null);
  }
  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      setNote(null);
      reload();
    }, 'Could not save');

  function pick(outfitId: string) {
    const mode = choosing;
    setChoosing(null);
    if (mode === 'worn') void change(() => wore(() => planner.markWorn(day, outfitId, wear?.note ?? null, nowIso(), { replace: wear?.outfit_id !== outfitId })));
    else void change(() => planner.setPlan(day, outfitId, nowIso()));
  }

  /** Record a wear, then apply the auto-laundry preference to it. */
  async function wore(record: () => Promise<unknown>) {
    await record();
    await launderWorn({ prefs, planner, garments }, day, today, nowIso());
  }

  const copyLastWeek = () =>
    void change(async () => {
      const added = await planner.copyWeek(addDays(from, -7), from, nowIso());
      Alert.alert(added ? `Planned ${added} day${added === 1 ? '' : 's'}` : 'Nothing to copy', added ? 'Days already planned were left as they were.' : 'Last week has no plans for the free days.');
    });

  const clearWeek = () =>
    confirmDestructive('Clear this week’s plan', 'Planned outfits are removed. The wear record is kept.', 'Clear', () =>
      void change(() => planner.clearPlans(from, to)),
    );

  /** Open the garment picker for a wear that has no saved outfit (garments load once). */
  const openAdHoc = () =>
    void run(async () => {
      setAllGarments(await garments.query({ limit: -1 }));
      setPicks([]);
      setAdHocNote(wear?.note ?? '');
      setChoosing('adhoc');
    }, 'Could not load your garments');

  const togglePick = (id: string) =>
    setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  // Replacing a recorded outfit asks first; adding to an empty day does not.
  const logAdHoc = () => (wear?.outfit_id ? confirmDestructive('Replace what you recorded?', 'The outfit saved for this day is replaced by the clothes you picked.', 'Replace', saveAdHoc) : saveAdHoc());
  const saveAdHoc = () =>
    void run(async () => {
      await wore(() => planner.markWornGarments(day, picks, adHocNote.trim() || null, nowIso(), { replace: true }));
      setChoosing(null);
      setPicks([]);
      setAdHocNote('');
      reload();
    }, 'Could not save');

  // With no saved outfits, logging individual clothes is the only way to record a wear.
  const recordWorn = () => (data.all.length > 0 ? setChoosing('worn') : openAdHoc());

  return (
    <Screen scroll>
      <ScreenHeader rule title="Plan" action={day !== today ? <Button title="Today" variant="ghost" onPress={() => select(today)} /> : undefined} />

      <View style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Button title="‹ Week" accessibilityLabel="Previous week" variant="ghost" onPress={() => select(addDays(day, -7))} />
          <AppText variant="label" color={t.muted} style={numeric}>{formatDay(from)} – {formatDay(to)}</AppText>
          <Button title="Week ›" accessibilityLabel="Next week" variant="ghost" onPress={() => select(addDays(day, 7))} />
        </View>

        <View style={{ flexDirection: 'row', gap: spacing.xxs }}>
        {week.map((d) => {
          const p = data.plans.find((x) => x.date === d);
          const w = data.wears.find((x) => x.date === d);
          const on = d === day;
          const date = fromDateKey(d);
          const state = w ? `worn ${w.outfit_name}` : p ? `planned ${p.outfit_name}` : 'no plan';
          const color = on ? t.onAccent : d === today ? t.accent : t.text;
          return (
            <Pressable
              key={d}
              onPress={() => select(d)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${formatDay(d)}${d === today ? ', today' : ''}, ${state}`}
              style={{
                flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md,
                borderRadius: radius.md, borderWidth: 1,
                borderColor: on || d === today ? t.accent : t.border,
                backgroundColor: on ? t.accent : t.bgElevated,
              }}
            >
              <AppText variant="caption" color={color}>{date.toLocaleDateString(undefined, { weekday: 'narrow' })}</AppText>
              <AppText variant="heading" color={color}>{date.getDate()}</AppText>
              <View style={{ height: 14, justifyContent: 'center' }}>
                {w ? <Ionicons name="checkmark" size={14} color={color} /> : p ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} /> : null}
              </View>
            </Pressable>
          );
        })}
        </View>
      </View>

      {data.all.length === 0 ? (
        <Card style={{ gap: spacing.md }}>
          <AppText variant="body" color={t.muted}>Create an outfit first, then plan it here.</AppText>
          <Button title="New outfit" onPress={() => router.push('/outfit/new')} />
          <Button title="Or log what you wore without an outfit" variant="secondary" disabled={busy} onPress={openAdHoc} />
        </Card>
      ) : (
        <>
          <Card style={{ gap: spacing.md }}>
            <SectionHeader title={`Planned · ${formatDay(day)}`} />
            <Rule />
            <AppText variant="body" color={plan ? t.text : t.muted}>{plan?.outfit_name ?? 'Nothing planned'}</AppText>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title={plan ? 'Change' : 'Choose outfit'} variant="secondary" disabled={busy} onPress={() => setChoosing('plan')} style={{ flex: 1 }} />
              {plan ? (
                <>
                  <Button title="View" variant="secondary" onPress={() => router.push(`/outfit/${plan.outfit_id}`)} style={{ flex: 1 }} />
                  <Button title="Remove" variant="ghost" disabled={busy} onPress={() => void change(() => planner.clearPlan(day))} style={{ flex: 1 }} />
                </>
              ) : null}
            </View>
          </Card>

          <Card style={{ gap: spacing.md }}>
            <SectionHeader title="Worn" />
            <Rule />
            {!past ? (
              <AppText variant="body" color={t.muted}>You can record this once the day arrives.</AppText>
            ) : wear ? (
              <>
                <AppText variant="body">{wear.outfit_name}</AppText>
                <TextField label="Wear note" value={note ?? wear.note ?? ''} onChangeText={setNote} placeholder="Add a note (optional)" multiline />
                {note != null && note !== (wear.note ?? '') ? (
                  <Button title="Save note" disabled={busy} onPress={() => void change(() => planner.setNote(day, note))} />
                ) : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                  <Button title="Wore something else" variant="secondary" disabled={busy} onPress={recordWorn} style={{ flex: 1 }} />
                  <Button
                    title="Not worn"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => confirmDestructive('Remove wear record', `Remove the record for ${formatDay(day)}?`, 'Remove', () => void change(() => planner.unmarkWorn(day)))}
                    style={{ flex: 1 }}
                  />
                </View>
                {data.all.length > 0 ? (
                  <Button title="Or log individual clothes" variant="ghost" disabled={busy} onPress={openAdHoc} />
                ) : null}
              </>
            ) : (
              <View style={{ gap: spacing.sm }}>
                {plan ? (
                  <Button title="Mark planned as worn" disabled={busy} onPress={() => void change(() => wore(() => planner.markWorn(day, plan.outfit_id, null, nowIso())))} />
                ) : null}
                <Button title={plan ? 'Wore something else' : 'Record what I wore'} variant="secondary" disabled={busy} onPress={recordWorn} />
                <Button title="Log individual clothes instead" variant="ghost" disabled={busy} onPress={openAdHoc} />
              </View>
            )}
          </Card>
        </>
      )}

      {data.all.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button title="Copy last week" variant="secondary" disabled={busy} onPress={copyLastWeek} style={{ flex: 1 }} />
          {data.plans.length > 0 ? <Button title="Clear week" variant="ghost" disabled={busy} onPress={clearWeek} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}

      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="Recent wear history" />
        <View style={{ marginTop: spacing.sm }}>
        {data.history.length === 0 ? (
          <AppText variant="body" color={t.muted}>Days you mark as worn appear here.</AppText>
        ) : (
          data.history.map((w, i) => (
            <View key={w.id}>
              {i > 0 ? <Rule /> : null}
              <Pressable onPress={() => select(w.date)} accessibilityRole="button" style={{ paddingVertical: spacing.md }}>
                <AppText variant="body" style={numeric}>{formatDay(w.date)} · {w.outfit_name}</AppText>
                {w.note ? <AppText variant="caption" color={t.muted}>{w.note}</AppText> : null}
              </Pressable>
            </View>
          ))
        )}
        </View>
      </Card>

      <Modal visible={choosing === 'plan' || choosing === 'worn'} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={() => setChoosing(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
          <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="title" header>Choose outfit</AppText>
              <Button title="Close" variant="ghost" onPress={() => setChoosing(null)} />
            </View>
            <Rule />
            <Button title="The clothes aren’t a saved outfit" variant="secondary" onPress={openAdHoc} />
          </View>
          <FlatList
            data={data.all}
            keyExtractor={(o) => o.id}
            contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
            renderItem={({ item: o }) => (
              <PressableScale onPress={() => pick(o.id)} accessibilityRole="button">
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <View style={{ flex: 1, gap: spacing.xxs }}>
                    <AppText variant="heading">{o.name}</AppText>
                    {o.occasion ? <AppText variant="caption" color={t.muted}>{o.occasion}</AppText> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={t.faint} />
                </Card>
              </PressableScale>
            )}
          />
        </SafeAreaView>
      </Modal>

      <GarmentPicker
        visible={choosing === 'adhoc'}
        garments={allGarments ?? []}
        selected={picks}
        onToggle={togglePick}
        onClose={() => setChoosing(null)}
        title="Log what you wore"
        countLabel={(n) => (n === 0 ? 'Pick at least one garment' : `${n} chosen`)}
        footer={
          <View style={{ gap: spacing.sm }}>
            <TextField label="Wear note" value={adHocNote} onChangeText={setAdHocNote} placeholder="Add a note (optional)" />
            <Button
              title={picks.length === 1 ? 'Log 1 garment' : `Log ${picks.length} garments`}
              disabled={busy || picks.length === 0}
              onPress={logAdHoc}
            />
          </View>
        }
      />
    </Screen>
  );
}
