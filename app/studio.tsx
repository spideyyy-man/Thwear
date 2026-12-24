import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Chip, LoadingView, Screen, SectionHeader } from '../src/components/ui';
import { COLOR_SWATCHES } from '../src/components/ColorPicker';
import { GarmentPicker } from '../src/components/GarmentPicker';
import Mannequin3D, { type WornItem } from '../src/components/Mannequin3D';
import { LoadError, useLoad } from '../src/components/screen-helpers';
import { radius, spacing, useTheme } from '../src/theme';
import { garmentLabel } from '../src/features/garments/display';
import { BODY_MODELS, bodyModel, shapeFor } from '../src/features/studio/models';

const ANGLES = [['Front', 0], ['Side', 90], ['Back', 180]] as const;

/** A small JPEG of the stored photo: the 3D view cannot read the file itself. */
async function photoData(path: string): Promise<string | null> {
  try {
    const image = await ImageManipulator.manipulate(path).resize({ width: 512 }).renderAsync();
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
    return base64 ? `data:image/jpeg;base64,${base64}` : null;
  } catch {
    return null; // a missing photo still leaves the garment its colour
  }
}

/** Dress one of the built-in 3D bodies in your own clothes. */
export default function StudioScreen() {
  const t = useTheme();
  const params = useLocalSearchParams<{ outfit?: string; garment?: string }>();
  const { garments, outfits, prefs } = useDb();
  const [selected, setSelected] = useState<string[] | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [view, setView] = useState({ angle: 0, turn: 0 });
  const [failed, setFailed] = useState(false);
  const onFail = useCallback(async () => setFailed(true), []);
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const [picking, setPicking] = useState(false);
  const [items, setItems] = useState<WornItem[]>([]);
  const photos = useRef(new Map<string, string | null>());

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
        if (path && !photos.current.has(path)) photos.current.set(path, await photoData(path));
        const swatch = COLOR_SWATCHES.find((c) => c.name.toLowerCase() === g.color?.trim().toLowerCase());
        next.push({ id: g.id, shape, photo: path ? (photos.current.get(path) ?? null) : null, color: swatch?.hex ?? '#b8afa3' });
      }
      if (current) setItems(next);
    })();
    return () => {
      current = false;
    };
  }, [worn]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const body = bodyModel(model ?? data.savedModel);
  const hidden = worn.filter((g) => !shapeFor(g.class_id));

  const viewHeight = Math.round(Math.min(440, height * 0.5));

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
              : `3D preview of a ${body.label.toLowerCase()} body wearing ${worn.length ? worn.map(garmentLabel).join(', ') : 'nothing yet'}`
          }
          style={{ height: viewHeight, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, backgroundColor: t.bgElevated, overflow: 'hidden' }}
        >
          <Mannequin3D
            body={body}
            items={items}
            angle={view.angle}
            turn={view.turn}
            onFail={onFail}
            skin="#c9b8a6"
            dom={{ scrollEnabled: false, style: { height: viewHeight - 2, backgroundColor: 'transparent' } }}
          />
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: spacing.sm }}>
          {ANGLES.map(([label, value]) => (
            <Chip key={label} label={label} selected={view.angle === value} onPress={() => setView((v) => ({ angle: value, turn: v.turn + 1 }))} />
          ))}
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl + bottom }}>
      <Button title={worn.length ? 'Change clothes' : 'Choose clothes'} onPress={() => setPicking(true)} />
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
        A preview of colour and combination, not of size or fit. Lay a garment flat on a plain background for the best result. Photos stay on this phone.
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
