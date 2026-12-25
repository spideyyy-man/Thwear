import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Chip, LoadingView, Screen, SectionHeader } from '../src/components/ui';
import { GarmentPicker } from '../src/components/GarmentPicker';
import Mannequin3D, { type FigureState, type WornItem } from '../src/components/Mannequin3D';
import { LoadError, useAction, useLoad } from '../src/components/screen-helpers';
import { radius, spacing, useTheme } from '../src/theme';
import { garmentLabel } from '../src/features/garments/display';
import { formatDay, toDateKey } from '../src/features/planner/dates';
import { BODY_MODELS, bodyModel, shapeFor } from '../src/features/studio/models';
import { garmentHex, photoData } from '../src/features/studio/photo';
import { newId, nowIso } from '../src/services/ids';

const NOTHING: WornItem[] = [];
const ANGLES = [['Front', 0], ['Side', 90], ['Back', 180]] as const;

/** Dress one of the built-in 3D bodies in your own clothes. */
export default function StudioScreen() {
  const t = useTheme();
  const router = useRouter();
  const { busy, run } = useAction();
  const params = useLocalSearchParams<{ outfit?: string; garment?: string }>();
  const { garments, outfits, prefs } = useDb();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [view, setView] = useState({ angle: 0, turn: 0 });
  const [figure, setFigure] = useState<FigureState>('building');
  const onState = useCallback(async (state: FigureState) => setFigure(state), []);
  /** A new number starts the 3D view afresh. */
  const [attempt, setAttempt] = useState(0);
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const [picking, setPicking] = useState(false);
  const [items, setItems] = useState<WornItem[] | null>(null);
  const photos = useRef(new Map<string, Promise<string | null>>());

  const fetcher = useCallback(async () => {
    const [all, retired, outfit, savedModel] = await Promise.all([
      garments.query({ limit: -1 }),
      // A retired piece can still be viewed from its own screen or an old outfit.
      garments.query({ retired: true, limit: -1 }),
      params.outfit ? outfits.getWithGarments(params.outfit) : null,
      prefs.get('body_model'),
    ]);
    const initial = outfit ? outfit.garments.map((g) => g.id) : params.garment ? [params.garment] : [];
    return { all, everything: [...all, ...retired], initial, savedModel };
  }, [garments, outfits, prefs, params.outfit, params.garment]);
  const { data, error, reload } = useLoad(fetcher);

  const ids = selected ?? data?.initial;
  const worn = useMemo(() => (data?.everything ?? []).filter((g) => ids?.includes(g.id)), [data, ids]);

  useEffect(() => {
    let current = true;
    void (async () => {
      const next: WornItem[] = [];
      for (const g of worn) {
        const shape = shapeFor(g.class_id);
        if (!shape) continue;
        const path = g.image_path;
        // The promise is kept, so quick taps never read the same photo twice.
        if (path && !photos.current.has(path)) photos.current.set(path, photoData(path, 512));
        const photo = path ? await photos.current.get(path)! : null;
        if (!current) return;
        next.push({ id: g.id, shape, photo, color: garmentHex(g.color) });
      }
      if (current) setItems(next);
    })();
    return () => {
      current = false;
    };
  }, [worn]);

  const body = bodyModel(model ?? data?.savedModel);
  const viewHeight = Math.round(Math.min(440, height * 0.5));
  // Remembered, because every render of a web view component sends all the photos across again.
  const mannequin = useMemo(
    () => (
      <Mannequin3D
        key={attempt}
        body={body}
        items={items ?? NOTHING}
        angle={view.angle}
        turn={view.turn}
        onState={onState}
        skin="#d9cbbd"
        dom={{ scrollEnabled: false, style: { height: viewHeight - 2, backgroundColor: 'transparent' } }}
      />
    ),
    [attempt, body, items, view, onState, viewHeight],
  );

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const failed = figure === 'failed';
  const building = figure === 'building' || (!items && !failed);
  const hidden = worn.filter((g) => !shapeFor(g.class_id));

  const save = () =>
    void run(async () => {
      const id = newId();
      const ts = nowIso();
      await outfits.create(
        { id, name: `Look ${formatDay(toDateKey(new Date()))}`, notes: null, occasion: null, created_at: ts, updated_at: ts },
        worn.map((g) => g.id),
      );
      router.replace(`/outfit/${id}`);
    }, 'Could not save the outfit');

  // The 3D view stays outside the scroll area, so turning the body never fights the page.
  return (
    <Screen padded={false}>
     <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm }}>
        <View
          accessible
          accessibilityLabel={
            failed
              ? 'The 3D preview cannot be drawn on this phone'
              : `${building ? 'Building the ' : ''}3D preview of a ${body.label.toLowerCase()} body wearing ${worn.length ? worn.map(garmentLabel).join(', ') : 'nothing yet'}`
          }
          accessibilityState={{ busy: building }}
          style={{ height: viewHeight, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, backgroundColor: t.bgElevated, overflow: 'hidden' }}
        >
          {mannequin}
        </View>
        {/* Beside the view above, not in it: a screen reader reads that one as a single picture. */}
        <View pointerEvents="none" accessibilityLiveRegion="polite" style={{ position: 'absolute', top: spacing.lg, left: 0, right: 0, alignItems: 'center' }}>
          {building ? (
            <View accessible accessibilityLabel="Building the 3D preview" style={{ backgroundColor: t.accentSoft, borderRadius: radius.pill, paddingHorizontal: spacing.md, paddingVertical: spacing.xs }}>
              <AppText variant="caption" color={t.text}>Building…</AppText>
            </View>
          ) : null}
        </View>
        {failed ? (
          <Button
            title="Try again"
            variant="secondary"
            onPress={() => {
              setFigure('building');
              setAttempt((n) => n + 1);
            }}
          />
        ) : null}

        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: spacing.sm }}>
          {ANGLES.map(([label, value]) => (
            <Chip key={label} label={label} selected={view.angle === value} onPress={() => setView((v) => ({ angle: value, turn: v.turn + 1 }))} />
          ))}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl + bottom }}>
      <Button title={worn.length ? 'Change clothes' : 'Choose clothes'} onPress={() => setPicking(true)} />
      {/* Only a look changed here: an outfit opened as it is saved already exists. */}
      {selected && worn.length >= 2 ? <Button title="Save as outfit" variant="secondary" onPress={save} loading={busy} /> : null}
      {hidden.length ? (
        <AppText variant="caption" color={t.muted}>
          Not shown in 3D: {hidden.map(garmentLabel).join(', ')}.
        </AppText>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <SectionHeader title="Body" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {BODY_MODELS.map((m) => (
            <Chip
              key={m.id}
              label={m.label}
              selected={body.id === m.id}
              onPress={() => {
                setModel(m.id);
                // Only a remembered choice: failing to save it costs nothing but a tap next time.
                void prefs.set('body_model', m.id).catch(() => {});
              }}
            />
          ))}
        </View>
      </View>

      <AppText variant="caption" color={t.muted}>
        A preview of colour and combination, not of size or fit. Lay a garment flat on a plain background of a different colour for the best result. Photos stay on this phone.
      </AppText>

      <GarmentPicker
        visible={picking}
        garments={data.all}
        selected={ids ?? []}
        onToggle={(id) => setSelected((ids ?? []).includes(id) ? (ids ?? []).filter((x) => x !== id) : [...(ids ?? []), id])}
        onClose={() => setPicking(false)}
        title="Try on"
        countLabel={(n) => `${n} selected`}
      />
      </ScrollView>
     </View>
    </Screen>
  );
}
