import React, { useCallback, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, LoadingView, Rule, Screen, ScreenHeader, SectionHeader, TextField } from '../../src/components/ui';
import { LoadError, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { PressableScale } from '../../src/components/motion';
import { useReducedMotion } from '../../src/components/ui';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { addDays, formatDay, fromDateKey, toDateKey, weekOf } from '../../src/features/planner/dates';
import { nowIso } from '../../src/services/ids';

export default function PlanScreen() {
  const t = useTheme();
  const router = useRouter();
  const { planner, outfits } = useDb();
  const [today, setToday] = useState(() => toDateKey(new Date()));
  const [day, setDay] = useState(today);
  const [choosing, setChoosing] = useState<'plan' | 'worn' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { busy, run } = useAction();
  const reducedMotion = useReducedMotion();
  const week = weekOf(day);
  const from = week[0]!;
  const to = week[6]!;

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
    void change(() =>
      mode === 'worn'
        ? planner.markWorn(day, outfitId, wear?.note ?? null, nowIso(), { replace: true })
        : planner.setPlan(day, outfitId, nowIso()),
    );
  }

  return (
    <Screen scroll>
      <ScreenHeader rule title="Plan" action={day !== today ? <Button title="Today" variant="ghost" onPress={() => select(today)} /> : undefined} />

      <View style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Button title="‹ Week" variant="ghost" onPress={() => select(addDays(day, -7))} />
          <AppText variant="label" color={t.muted} style={numeric}>{formatDay(from)} – {formatDay(to)}</AppText>
          <Button title="Week ›" variant="ghost" onPress={() => select(addDays(day, 7))} />
        </View>

        <View style={{ flexDirection: 'row', gap: spacing.xs }}>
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
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button title="Wore something else" variant="secondary" disabled={busy} onPress={() => setChoosing('worn')} style={{ flex: 1 }} />
                  <Button
                    title="Not worn"
                    variant="ghost"
                    disabled={busy}
                    onPress={() => confirmDestructive('Remove wear record', `Remove the record for ${formatDay(day)}?`, 'Remove', () => void change(() => planner.unmarkWorn(day)))}
                    style={{ flex: 1 }}
                  />
                </View>
              </>
            ) : (
              <View style={{ gap: spacing.sm }}>
                {plan ? (
                  <Button title="Mark planned as worn" disabled={busy} onPress={() => void change(() => planner.markWorn(day, plan.outfit_id, null, nowIso()))} />
                ) : null}
                <Button title={plan ? 'Wore something else' : 'Record what I wore'} variant="secondary" disabled={busy} onPress={() => setChoosing('worn')} />
              </View>
            )}
          </Card>
        </>
      )}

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

      <Modal visible={choosing != null} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={() => setChoosing(null)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
          <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="title" header>Choose outfit</AppText>
              <Button title="Close" variant="ghost" onPress={() => setChoosing(null)} />
            </View>
            <Rule />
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
    </Screen>
  );
}
