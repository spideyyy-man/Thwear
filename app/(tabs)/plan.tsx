import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, LoadingView, Rule, Screen, ScreenHeader, SectionHeader, TextField } from '../../src/components/ui';
import { GarmentPicker } from '../../src/components/GarmentPicker';
import { MonthGrid, dayLabel } from '../../src/components/MonthGrid';
import { OutfitChooser } from '../../src/components/OutfitChooser';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { LoadError, cancelEdit, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { FadeIn } from '../../src/components/motion';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { addDays, addMonths, formatDay, formatMonth, fromDateKey, monthOf, toDateKey, weekOf } from '../../src/features/planner/dates';
import type { Garment } from '../../src/features/garments/types';
import { nowIso } from '../../src/services/ids';
import { recordWear } from '../../src/features/planner/record';

export default function PlanScreen() {
  const t = useTheme();
  const router = useRouter();
  const { planner, outfits, garments, prefs } = useDb();
  const [today, setToday] = useState(() => toDateKey(new Date()));
  const params = useLocalSearchParams<{ date?: string }>();
  const [day, setDay] = useState(today);
  const [view, setView] = useState<'week' | 'month'>('week');
  const [choosing, setChoosing] = useState<'plan' | 'worn' | 'adhoc' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Clothes logged without a saved outfit: the picker's own selection and note, and what it opened with.
  const [picks, setPicks] = useState<string[]>([]);
  const [adHocNote, setAdHocNote] = useState('');
  const [opened, setOpened] = useState<{ ids: string[]; note: string }>({ ids: [], note: '' });
  const [allGarments, setAllGarments] = useState<Garment[]>([]);
  const { busy, run } = useAction();

  const week = weekOf(day);
  const anchor = view === 'month' ? `${day.slice(0, 7)}-01` : week[0]!;
  const fetcher = useCallback(async () => {
    setToday(toDateKey(new Date()));
    const days = view === 'month' ? monthOf(anchor) : weekOf(anchor);
    const from = days[0]!;
    const to = days[days.length - 1]!;
    const [plans, wears, photos, outfitCount, history] = await Promise.all([
      planner.plansBetween(from, to),
      planner.wornBetween(from, to),
      view === 'month' ? planner.photosBetween(from, to) : new Map<string, string>(),
      outfits.count(),
      planner.history(10),
    ]);
    // The clothes themselves are only shown under a week.
    const planned = view === 'week' ? await Promise.all([...new Set(plans.map((p) => p.outfit_id))].map((id) => outfits.getWithGarments(id))) : [];
    const worn = view === 'week' ? await planner.withClothes(wears) : [];
    return { view, anchor, days, plans, wears, planned, worn, photos, outfitCount, history };
  }, [planner, outfits, view, anchor]);
  const { data, error, reload } = useLoad(fetcher);

  // Until the new dates arrive, keep showing the old ones: blank days would read as "nothing planned".
  const stale = data != null && (data.view !== view || data.anchor !== anchor);
  const shown = !data || data.view === 'month' || data.days.includes(day) ? day : data.days[week.indexOf(day)]!;
  const plan = data?.plans.find((p) => p.date === shown);
  const wear = data?.wears.find((w) => w.date === shown);
  const plannedClothes = data?.planned.find((o) => o?.id === plan?.outfit_id)?.garments ?? [];
  const wornClothes = data?.worn.find((w) => w.date === shown)?.garments ?? [];
  const noteDirty = note != null && note !== (wear?.note ?? '');
  const locked = busy || stale;

  function select(next: string, as = view) {
    cancelEdit(noteDirty && next !== day, () => {
      if (next !== day) setNote(null);
      setDay(next);
      setView(as);
    });
  }

  // A day can be opened from wear history. The parameter is used once, so the same day can be opened again.
  useEffect(() => {
    if (!params.date) return;
    router.setParams({ date: undefined });
    if (/^\d{4}-\d{2}-\d{2}$/.test(params.date)) select(params.date, 'week');
  }, [params.date]);

  // Left open past midnight on "today": follow the day, unless something is half done.
  const lastToday = useRef(today);
  useEffect(() => {
    // On first showing the day may just have come from the parameter, which must win.
    if (lastToday.current === today) return;
    if (day === lastToday.current && !noteDirty && !choosing) setDay(today);
    lastToday.current = today;
  }, [today]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const past = shown <= today;
  const hasOutfits = data.outfitCount > 0;
  const step = (by: number) => select(view === 'month' ? addMonths(day, by) : addDays(day, by * 7));

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      reload();
    }, 'Could not save');

  /** A change that settles the day's wear record, and with it any note still being typed. */
  const changeWear = (action: () => Promise<unknown>) =>
    change(async () => {
      await action();
      setNote(null);
    });

  /** Changing what a day already records asks first; recording an empty day does not. */
  const confirmReplace = (save: () => void) =>
    wear
      ? confirmDestructive('Replace what you recorded?', `${formatDay(day)} already has “${wear.outfit_name}”. It is replaced by what you picked.`, 'Replace', save)
      : save();

  function pick(outfitId: string) {
    if (choosing === 'plan') {
      setChoosing(null);
      void change(() => planner.setPlan(day, outfitId, nowIso()));
    } else if (wear?.outfit_id === outfitId) {
      setChoosing(null); // already recorded, perhaps with extra clothes added since
    } else {
      confirmReplace(() => {
        setChoosing(null);
        void changeWear(() => wore(() => planner.markWorn(day, outfitId, note ?? wear?.note ?? null, nowIso(), { replace: !!wear })));
      });
    }
  }

  /** Change what the day records, then apply the auto-laundry preference to it. */
  const wore = (record: () => Promise<unknown>) => recordWear({ prefs, planner, garments }, day, today, nowIso(), record);

  const copyLastWeek = () =>
    void change(async () => {
      const added = await planner.copyWeek(addDays(anchor, -7), anchor, nowIso());
      Alert.alert(added ? `Planned ${added} day${added === 1 ? '' : 's'}` : 'Nothing to copy', added ? 'Days already planned were left as they were.' : 'Last week has no plans for the free days.');
    });

  const clearWeek = () =>
    confirmDestructive('Clear this week’s plan', 'Planned outfits are removed. The wear record is kept.', 'Clear', () =>
      void change(() => planner.clearPlans(anchor, addDays(anchor, 6))),
    );

  /** Open the garment picker for a wear that has no saved outfit, starting from what the day already records. */
  const openAdHoc = () =>
    void run(async () => {
      const [owned, retired, ids] = await Promise.all([
        garments.query({ limit: -1 }),
        garments.query({ retired: true, limit: -1 }),
        planner.wornGarmentIds(day),
      ]);
      const startNote = note ?? wear?.note ?? '';
      // Clothes retired since then were still there to wear that day, up to the day they left.
      setAllGarments([...owned, ...retired.filter((g) => ids.includes(g.id) || toDateKey(new Date(g.retired_at!)) >= day)]);
      setPicks(ids);
      setAdHocNote(startNote);
      setOpened({ ids, note: startNote });
      setChoosing('adhoc');
    }, 'Could not load your garments');

  const togglePick = (id: string) =>
    setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const picksChanged =
    adHocNote !== opened.note || picks.length !== opened.ids.length || picks.some((id) => !opened.ids.includes(id));

  const logAdHoc = () =>
    confirmReplace(() =>
      void changeWear(async () => {
        await wore(() => planner.markWornGarments(day, picks, adHocNote.trim() || null, nowIso(), { replace: !!wear }));
        setChoosing(null);
      }),
    );

  // With no saved outfits, logging individual clothes is the only way to record a wear.
  const recordWorn = () => (hasOutfits ? setChoosing('worn') : openAdHoc());

  return (
    <Screen scroll>
      <ScreenHeader rule title="Plan" action={day !== today ? <Button title="Today" variant="ghost" onPress={() => select(today)} /> : undefined} />

      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Chip label="Week" selected={view === 'week'} onPress={() => setView('week')} />
        <Chip label="Month" selected={view === 'month'} onPress={() => setView('month')} />
      </View>

      <View style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Button title={view === 'month' ? '‹ Month' : '‹ Week'} accessibilityLabel={`Previous ${view}`} variant="ghost" onPress={() => step(-1)} />
          <AppText variant="label" color={t.muted} style={[numeric, { flex: 1, textAlign: 'center' }]}>
            {data.view === 'month' ? formatMonth(data.anchor) : `${formatDay(data.days[0]!)} – ${formatDay(data.days[6]!)}`}
          </AppText>
          <Button title={view === 'month' ? 'Month ›' : 'Week ›'} accessibilityLabel={`Next ${view}`} variant="ghost" onPress={() => step(1)} />
        </View>

        {data.view === 'month' ? (
          <FadeIn key={`month ${data.anchor}`}>
            <MonthGrid
              days={data.days}
              month={data.anchor}
              selected={day}
              today={today}
              plans={data.plans}
              wears={data.wears}
              photos={data.photos}
              onSelect={(d) => select(d, 'week')}
            />
          </FadeIn>
        ) : (
          <FadeIn key={data.anchor} style={{ flexDirection: 'row', gap: spacing.xxs }}>
            {data.days.map((d) => {
              const p = data.plans.find((x) => x.date === d);
              const w = data.wears.find((x) => x.date === d);
              const on = d === shown;
              const date = fromDateKey(d);
              const color = on ? t.onAccent : d === today ? t.accent : t.text;
              return (
                <Pressable
                  key={d}
                  onPress={() => select(d)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={dayLabel(d, today, w, p)}
                  style={{
                    flex: 1, alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md,
                    borderRadius: radius.md, borderWidth: 1,
                    borderColor: on || d === today ? t.accent : t.border,
                    backgroundColor: on ? t.accent : t.bgElevated,
                  }}
                >
                  <AppText variant="caption" color={color}>{date.toLocaleDateString(undefined, { weekday: 'narrow' })}</AppText>
                  <AppText variant="heading" color={color} numberOfLines={1} fit>{date.getDate()}</AppText>
                  <View style={{ height: 14, justifyContent: 'center' }}>
                    {w ? <Ionicons name="checkmark" size={14} color={color} /> : p ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </FadeIn>
        )}
      </View>

      {data.view === 'week' ? (
        <View style={{ gap: spacing.lg, opacity: stale ? 0.5 : 1 }}>
          {!hasOutfits ? (
            <Card style={{ gap: spacing.md }}>
              <AppText variant="body" color={t.muted}>Create an outfit first, then plan it here.</AppText>
              <Button title="New outfit" onPress={() => router.push('/outfit/new')} />
              {past && !wear ? (
                <Button title="Or log what you wore without an outfit" variant="secondary" disabled={locked} onPress={openAdHoc} />
              ) : null}
            </Card>
          ) : (
            <Card style={{ gap: spacing.md }}>
              <SectionHeader title={`Planned · ${formatDay(shown)}`} />
              <Rule />
              <AppText variant="body" color={plan ? t.text : t.muted}>{plan?.outfit_name ?? 'Nothing planned'}</AppText>
              {/* Worn as planned: the same clothes are shown once, under Worn. */}
              {wear && wear.outfit_id === plan?.outfit_id ? null : <OutfitComposition garments={plannedClothes} />}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                <Button title={plan ? 'Change' : 'Choose outfit'} variant={plan || wear || shown < today ? 'secondary' : 'primary'} disabled={locked} onPress={() => setChoosing('plan')} style={{ flexGrow: 1 }} />
                {plan ? (
                  <>
                    <Button title="View" variant="secondary" onPress={() => router.push(`/outfit/${plan.outfit_id}`)} style={{ flexGrow: 1 }} />
                    <Button title="Remove" variant="ghost" disabled={locked} onPress={() => void change(() => planner.clearPlan(day))} style={{ flexGrow: 1 }} />
                  </>
                ) : null}
              </View>
            </Card>
          )}

          {hasOutfits || wear ? (
            <Card style={{ gap: spacing.md }}>
              <SectionHeader title="Worn" />
              <Rule />
              {wear ? (
                <>
                  <AppText variant="body">{wear.outfit_name}</AppText>
                  <OutfitComposition garments={wornClothes} />
                  <TextField label="Wear note" value={note ?? wear.note ?? ''} onChangeText={setNote} placeholder="Add a note (optional)" multiline />
                  {noteDirty ? <Button title="Save note" disabled={locked} onPress={() => void changeWear(() => planner.setNote(day, note))} /> : null}
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                    {past ? <Button title="Wore something else" variant="secondary" disabled={locked} onPress={recordWorn} style={{ flexGrow: 1 }} /> : null}
                    <Button
                      title="Not worn"
                      variant="ghost"
                      disabled={locked}
                      onPress={() => confirmDestructive('Remove wear record', `Remove the record for ${formatDay(day)}?`, 'Remove', () => void changeWear(() => wore(() => planner.unmarkWorn(day))))}
                      style={{ flexGrow: 1 }}
                    />
                  </View>
                  {past && hasOutfits ? <Button title="Or log individual clothes" variant="ghost" disabled={locked} onPress={openAdHoc} /> : null}
                </>
              ) : !past ? (
                <AppText variant="body" color={t.muted}>You can record this once the day arrives.</AppText>
              ) : (
                <View style={{ gap: spacing.sm }}>
                  {plan ? (
                    <Button title="Mark planned as worn" disabled={locked} onPress={() => void changeWear(() => wore(() => planner.markWorn(day, plan.outfit_id, null, nowIso())))} />
                  ) : null}
                  <Button title={plan ? 'Wore something else' : 'Record what I wore'} variant={!plan && shown < today ? 'primary' : 'secondary'} disabled={locked} onPress={recordWorn} />
                  <Button title="Log individual clothes instead" variant="ghost" disabled={locked} onPress={openAdHoc} />
                </View>
              )}
            </Card>
          ) : null}

          {hasOutfits ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              <Button title="Copy last week" variant="ghost" disabled={locked} onPress={copyLastWeek} style={{ flexGrow: 1 }} />
              {data.plans.length > 0 ? <Button title="Clear week" variant="ghost" disabled={locked} onPress={clearWeek} style={{ flexGrow: 1 }} /> : null}
            </View>
          ) : null}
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
              <Pressable onPress={() => select(w.date, 'week')} accessibilityRole="button" style={{ paddingVertical: spacing.md }}>
                <AppText variant="body" style={numeric}>{formatDay(w.date)} · {w.outfit_name}</AppText>
                {w.note ? <AppText variant="caption" color={t.muted}>{w.note}</AppText> : null}
              </Pressable>
            </View>
          ))
        )}
        </View>
      </Card>

      {choosing === 'plan' || choosing === 'worn' ? (
        <OutfitChooser
          title={`Outfit for ${formatDay(day)}`}
          onPick={pick}
          onClose={() => setChoosing(null)}
          action={
            choosing === 'worn' ? <Button title="The clothes aren’t a saved outfit" variant="secondary" disabled={busy} onPress={openAdHoc} /> : undefined
          }
        />
      ) : null}

      <GarmentPicker
        visible={choosing === 'adhoc'}
        garments={allGarments}
        selected={picks}
        onToggle={togglePick}
        onClose={() => cancelEdit(picksChanged, () => setChoosing(null))}
        title="Log what you wore"
        countLabel={(n) => (n === 0 ? 'Pick at least one garment' : `${n} chosen`)}
        footer={
          <View style={{ gap: spacing.sm }}>
            <TextField label="Wear note" value={adHocNote} onChangeText={setAdHocNote} placeholder="Add a note (optional)" />
            <Button
              title={picks.length === 1 ? 'Log 1 garment' : `Log ${picks.length} garments`}
              disabled={busy || picks.length === 0 || !picksChanged}
              onPress={logAdHoc}
            />
          </View>
        }
      />
    </Screen>
  );
}
