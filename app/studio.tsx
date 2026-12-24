import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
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
  const [angle, setAngle] = useState(0);
  const [picking, setPicking] = useState(false);
  const [items, setItems] = useState<WornItem[]>([]);
  const photos = useRef(new Map<string, string | null>());

  const fetcher = useCallback(async () => {
    const [all, outfit, savedModel] = await Promise.all([
      garments.query({ limit: -1 }),
      params.outfit ? outfits.getWithGarments(params.outfit) : null,
      prefs.get('body_model'),
    ]);
    const initial = outfit ? outfit.garments.map((g) => g.id) : params.garment ? [params.garment] : [];
    return { all, initial, savedModel };
  }, [garments, outfits, prefs, params.outfit, params.garment]);
  const { data, error, reload } = useLoad(fetcher);

  const ids = selected ?? data?.initial;
  const worn = useMemo(() => (data?.all ?? []).filter((g) => ids?.includes(g.id)), [data, ids]);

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

  return (
    <Screen scroll>
      <View
        accessible
        accessibilityLabel={`3D preview of a ${body.label.toLowerCase()} body wearing ${worn.length ? worn.map(garmentLabel).join(', ') : 'nothing yet'}`}
        style={{ height: 440, borderRadius: radius.lg, borderWidth: 1, borderColor: t.border, backgroundColor: t.bgElevated, overflow: 'hidden' }}
      >
        <Mannequin3D body={body} items={items} angle={angle} skin="#c9b8a6" dom={{ scrollEnabled: false, style: { height: 438, backgroundColor: 'transparent' } }} />
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: spacing.sm }}>
        {ANGLES.map(([label, value]) => (
          <Chip key={label} label={label} selected={angle === value} onPress={() => setAngle(value)} />
        ))}
      </View>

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
    </Screen>
  );
}
