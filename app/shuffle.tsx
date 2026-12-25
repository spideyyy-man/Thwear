import React, { useCallback, useMemo, useState } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, EmptyState, Field, LoadingView, Screen, TextField } from '../src/components/ui';
import { FadeIn } from '../src/components/motion';
import { OutfitComposition } from '../src/components/OutfitComposition';
import { useUndo } from '../src/components/Undo';
import { LoadError, confirmDestructive, useAction, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { newId, nowIso } from '../src/services/ids';
import { garmentLabel } from '../src/features/garments/display';
import { launderWorn } from '../src/features/garments/laundry';
import { OCCASIONS } from '../src/features/outfits/validation';
import { formatDay, toDateKey } from '../src/features/planner/dates';
import { WearConflictError } from '../src/features/planner/repository';
import { suggest } from '../src/features/suggest/engine';
import { blockPair, clearBlockedPairs, loadSuggestData, outfitReasons, readyOutfits, unblockPair } from '../src/features/suggest/repository';
import { parseTemperature, type TempUnit } from '../src/features/suggest/temperature';

const UNIT = 'temperature_unit';
/** 'YYYY-MM-DD 18': yesterday's temperature says nothing about today. */
const TEMPERATURE = 'temperature_today';

/** A small repeatable random, so coming back to the screen shows the same look. */
const seeded = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

export default function SuggestScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, garments, outfits, planner, prefs } = useDb();
  const undo = useUndo();
  const { busy, run } = useAction();
  const [saved, setSaved] = useState(false);
  const [occasion, setOccasion] = useState<string | null>(null);
  const [layer, setLayer] = useState(false);
  const [typed, setTyped] = useState<{ day: string; text: string; unit: TempUnit } | null>(null);
  /** Looks already shown, newest last. */
  const [seen, setSeen] = useState<string[]>([]);
  const [seed] = useState(() => 1 + Math.floor(Math.random() * 1_000_000));
  /** The two pieces being marked as not together, or null when not choosing. */
  const [clash, setClash] = useState<string[] | null>(null);
  const [wornKey, setWornKey] = useState<string | null>(null);

  const fetcher = useCallback(async () => {
    const [closet, unit, stored] = await Promise.all([loadSuggestData(db), prefs.get(UNIT), prefs.get(TEMPERATURE)]);
    const today = toDateKey(new Date());
    const [day, text = ''] = (stored ?? '').split(' ');
    return { ...closet, today, unit: (unit === 'F' ? 'F' : 'C') as TempUnit, text: day === today ? text : '' };
  }, [db, prefs]);
  const { data, error, reload } = useLoad(fetcher);

  const today = data?.today ?? '';
  const { text, unit } = (typed?.day === today ? typed : data) ?? { text: '', unit: 'C' as TempUnit };
  const temperature = parseTemperature(text, unit);

  /** Saved on every change, so leaving at once loses nothing. If that fails, only remembering it is lost. */
  const type = (next: string, nextUnit: TempUnit) => {
    setTyped({ day: today, text: next, unit: nextUnit });
    Promise.all([prefs.set(UNIT, nextUnit), prefs.set(TEMPERATURE, `${today} ${next.trim()}`)]).catch(() => {});
  };

  const shown = useMemo(() => {
    if (!data) return null;
    if (saved) {
      const { ready, why } = readyOutfits(data.outfits, { occasion, blocked: data.blocked });
      // The one shown longest ago: the order changes when an outfit is worn, so counting along would skip some.
      const outfit = [...ready].sort((a, b) => seen.lastIndexOf(a.id) - seen.lastIndexOf(b.id))[0];
      if (!outfit) return { look: null, outfit, why, blocked: false };
      return {
        look: { key: outfit.id, pieces: outfit.garments, reasons: outfitReasons(outfit, data.today), notes: [], suitsOccasion: true, only: ready.length === 1 },
        outfit,
        why: null,
        blocked: false,
      };
    }
    const result = suggest(data.closet, {
      today: data.today,
      occasion,
      temperature: temperature === 'invalid' ? null : temperature,
      unit,
      layer,
      blocked: data.blocked,
      seen,
      random: seeded(seed + seen.length),
    });
    return { ...result, outfit: undefined, why: null };
  }, [data, saved, occasion, temperature, unit, layer, seen, seed]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data || !shown) return <LoadingView />;
  const { look, outfit } = shown;
  const worn = look !== null && wornKey === `${today} ${look.key}`;

  const another = () => {
    if (!look) return;
    setClash(null);
    setSeen((keys) => [...keys, look.key]);
    // Clothes just worn should rest, and may be in the wash by now.
    if (worn) reload();
  };

  const switchTo = (next: boolean) => {
    setSaved(next);
    setSeen([]);
    setClash(null);
  };

  const save = () =>
    void run(async () => {
      if (!look) return;
      const id = newId();
      const ts = nowIso();
      await outfits.create(
        { id, name: `Look for ${formatDay(today)}`, notes: null, occasion: look.suitsOccasion ? occasion : null, created_at: ts, updated_at: ts },
        look.pieces.map((g) => g.id),
      );
      router.replace(`/outfit/${id}`);
    }, 'Could not save the outfit');

  const wear = (replace = false) => {
    let recorded: string | null = null;
    void run(async () => {
      if (!look) return;
      const day = toDateKey(new Date());
      const ids = look.pieces.map((g) => g.id);
      // A day keeps its note when the clothes change.
      const note = (await planner.wornBetween(day, day))[0]?.note ?? null;
      try {
        if (outfit) await planner.markWorn(day, outfit.id, note, nowIso(), { replace });
        else await planner.markWornGarments(day, ids, note, nowIso(), { replace });
      } catch (e) {
        if (!(e instanceof WearConflictError)) throw e;
        recorded = e.outfitName;
        return;
      }
      await launderWorn({ prefs, planner, garments }, day, day, nowIso(), ids);
      setWornKey(`${day} ${look.key}`);
      AccessibilityInfo.announceForAccessibility?.('Recorded as worn today');
    }, 'Could not record it').then(() => {
      if (recorded) confirmDestructive('Replace today’s record?', `Today is recorded as “${recorded}”.`, 'Replace', () => wear(true));
    });
  };

  const block = (a: string, b: string) =>
    void run(async () => {
      const names = [a, b].map((id) => garmentLabel(look!.pieces.find((g) => g.id === id)!));
      await blockPair(db, a, b, nowIso());
      setClash(null);
      reload();
      undo.offer({ message: `${names.join(' and ')} will not be suggested together`, undo: () => unblockPair(db, a, b) });
    }, 'Could not save that');

  const notTogether = () => {
    if (!look) return;
    const [a, b] = look.pieces;
    if (look.pieces.length === 2) block(a!.id, b!.id);
    else setClash([]);
  };

  const tapClash = (id: string) => {
    if (!clash) return;
    if (clash.includes(id)) setClash(clash.filter((x) => x !== id));
    else if (clash.length === 1) block(clash[0]!, id);
    else setClash([id]);
  };

  const allowAll = () =>
    void run(async () => {
      const restore = await clearBlockedPairs(db);
      reload();
      undo.offer({ message: 'Every pair can be suggested again', undo: restore });
    }, 'Could not clear the pairs');

  return (
    <Screen scroll>
      <View style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Chip label="New looks" selected={!saved} onPress={() => switchTo(false)} />
          <Chip label="My outfits" selected={saved} onPress={() => switchTo(true)} />
        </View>
        <Field label="Occasion">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: spacing.sm }}>
            {OCCASIONS.map((o) => (
              <Chip key={o} label={o} selected={occasion === o} onPress={() => { setOccasion(occasion === o ? null : o); setSeen([]); }} />
            ))}
          </ScrollView>
        </Field>
        {saved ? null : (
          <Field label="Temperature today">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
              <View style={{ flexGrow: 1, flexBasis: 96 }}>
                <TextField value={text} onChangeText={(next) => type(next, unit)} placeholder="Optional" keyboardType="numeric" maxLength={4} />
              </View>
              {(['C', 'F'] as const).map((u) => (
                <Chip key={u} label={`°${u}`} selected={unit === u} onPress={() => type(text, u)} />
              ))}
              <Chip label="Add a layer" selected={layer} onPress={() => setLayer((v) => !v)} />
            </View>
            {temperature === 'invalid' ? (
              <View accessibilityLiveRegion="polite">
                <AppText variant="caption" color={t.danger}>Enter whole degrees, for example {unit === 'F' ? '64' : '18'}.</AppText>
              </View>
            ) : null}
          </Field>
        )}
      </View>

      {!look ? (
        saved ? (
          <EmptyState
            icon="albums-outline"
            title="No outfit is ready"
            message={shown.why ?? ''}
            action={<Button title="Suggest a new look" onPress={() => switchTo(false)} />}
          />
        ) : shown.blocked ? (
          <EmptyState
            icon="shuffle-outline"
            title="No looks left"
            message="The pairs you marked as not together leave nothing to suggest."
            action={<Button title="Clear blocked pairs" onPress={allowAll} disabled={busy} />}
          />
        ) : (
          <EmptyState
            icon="shuffle-outline"
            title="Not enough to suggest"
            message="Add a top and a bottom, or a dress, give each one a category, and make sure they are not in the laundry."
            action={<Button title="Add a garment" onPress={() => router.push('/garment/new')} />}
          />
        )
      ) : (
        <View style={{ gap: spacing.lg }}>
          <FadeIn key={look.pieces.map((g) => g.id).join()}>
            <OutfitComposition garments={look.pieces} />
          </FadeIn>
          <View accessibilityLiveRegion="polite" style={{ gap: spacing.sm }}>
            {outfit ? <AppText variant="heading" header>{outfit.name}</AppText> : null}
            <AppText variant="label">{look.pieces.map(garmentLabel).join(' · ')}</AppText>
            {look.reasons.length ? <AppText variant="body" color={t.muted}>{look.reasons.join(' ')}</AppText> : null}
            {look.notes.map((note) => (
              <AppText key={note} variant="caption" color={t.warn}>{note}</AppText>
            ))}
          </View>

          {clash ? (
            <Card style={{ gap: spacing.md }}>
              <AppText variant="body">Which two don’t go together?</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {look.pieces.map((g) => (
                  <Chip key={g.id} label={garmentLabel(g)} selected={clash.includes(g.id)} onPress={() => tapClash(g.id)} />
                ))}
              </View>
              <Button title="Cancel" variant="ghost" onPress={() => setClash(null)} />
            </Card>
          ) : null}

          <Button title={worn ? 'Worn today' : 'Wear today'} onPress={() => wear()} disabled={busy || worn} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button title="Another" variant="secondary" onPress={another} disabled={look.only} style={{ flex: 1 }} />
            {outfit ? (
              <Button title="Open outfit" variant="secondary" onPress={() => router.push(`/outfit/${outfit.id}`)} style={{ flex: 1 }} />
            ) : (
              <Button title="Save as outfit" variant="secondary" onPress={save} disabled={busy || look.pieces.length < 2} style={{ flex: 1 }} />
            )}
          </View>
          {look.only ? (
            <AppText variant="caption" color={t.muted}>
              {saved ? 'No other saved outfit is ready for these choices.' : 'No other look fits these choices.'}
            </AppText>
          ) : null}
          {!outfit && !clash && look.pieces.length > 1 ? (
            <Button title="Not together" variant="ghost" onPress={notTogether} disabled={busy} />
          ) : null}
          {!outfit && data.blocked.size > 0 ? (
            <Button
              title={`Allow ${data.blocked.size === 1 ? 'the blocked pair' : `all ${data.blocked.size} blocked pairs`} again`}
              variant="ghost"
              onPress={allowAll}
              disabled={busy}
            />
          ) : null}
        </View>
      )}
    </Screen>
  );
}
