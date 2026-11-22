import React, { useCallback, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, LoadingView, Screen, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker } from '../../src/components/ColorPicker';
import { radius, spacing, useTheme } from '../../src/theme';
import { nowIso } from '../../src/services/ids';
import { ImageService } from '../../src/services/images';
import type { Garment } from '../../src/features/garments/types';
import { garmentLabel } from '../../src/features/garments/display';
import { validateGarment } from '../../src/features/garments/validation';

export default function GarmentDetailScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { garments } = useDb();
  const [g, setG] = useState<Garment | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [classId, setClassId] = useState<number | null>(null);
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('');
  const [notes, setNotes] = useState('');
  const [available, setAvailable] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const row = id ? await garments.getById(id) : null;
      const attrs = id && row ? await garments.getAttributes(id) : {};
      if (!active) return;
      setG(row);
      setLoaded(true);
      if (row) {
        setName(row.name);
        setClassId(row.class_id);
        setColor(row.color ?? '');
        setNotes(row.notes ?? '');
        setAvailable(row.available === 1);
        setBrand(attrs.brand ?? '');
        setMaterial(attrs.material ?? '');
      }
    })();
    return () => {
      active = false;
    };
  }, [id, garments]);

  useFocusEffect(load);

  if (!loaded) return <LoadingView />;
  if (!g) {
    return (
      <Screen>
        <AppText variant="heading">Garment not found</AppText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  async function save() {
    const check = validateGarment({ hasPhoto: g!.image_path != null, classId, color }, { requirePhoto: false });
    if (!check.ok) {
      Alert.alert('Almost there', check.errors.join('\n'));
      return;
    }
    setSaving(true);
    try {
      const ts = nowIso();
      await garments.update(
        g!.id,
        { name: name.trim(), class_id: classId, color: color.trim() || null, notes: notes.trim() || null, available: available ? 1 : 0 },
        ts,
      );
      // season is deliberately not passed: setAttributes only touches given keys, so stored seasons survive.
      await garments.setAttributes(g!.id, { brand: brand.trim(), material: material.trim() }, ts);
      Alert.alert('Saved', 'Garment updated.');
      load();
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  function remove() {
    Alert.alert('Delete garment', `Delete “${garmentLabel(g!)}”? This removes it from any outfits too.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          // Remove the row, then clean up its image file if the garment owned it (a garment created
          // from an import shares the ingestion original, so that file is kept).
          const { orphanImagePath } = await garments.removeWithImage(g!.id);
          if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
          router.back();
        },
      },
    ]);
  }

  return (
    <Screen scroll>
      {g.image_path ? (
        <Image
          source={{ uri: g.image_path }}
          style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: radius.lg, backgroundColor: t.bgElevated }}
          contentFit="contain"
        />
      ) : (
        <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl }}>
          <AppText variant="body" color={t.muted}>No photo</AppText>
        </Card>
      )}

      <Field label="Category"><ClassPicker value={classId} onChange={setClassId} /></Field>
      <Field label="Colour">
        <ColorPicker value={color} onChange={setColor} />
        <TextField value={color} onChangeText={setColor} placeholder="Or type a custom colour" />
      </Field>
      <Field label="Name (optional)"><TextField value={name} onChangeText={setName} placeholder={garmentLabel({ name: '', color, class_id: classId })} /></Field>
      <Field label="Brand"><TextField value={brand} onChangeText={setBrand} placeholder="Optional" /></Field>
      <Field label="Material"><TextField value={material} onChangeText={setMaterial} placeholder="Optional" /></Field>
      <Field label="Notes"><TextField value={notes} onChangeText={setNotes} multiline placeholder="Optional" /></Field>

      <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flex: 1, paddingRight: spacing.md }}>
          <AppText variant="body">Available</AppText>
          <AppText variant="caption" color={t.muted}>Unavailable garments stay in your closet but are flagged.</AppText>
        </View>
        <Switch value={available} onValueChange={setAvailable} trackColor={{ true: t.accent, false: t.border }} />
      </Card>

      <Button title="Save changes" onPress={save} loading={saving} />
      <Button title="Delete garment" variant="danger" onPress={remove} />
    </Screen>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <AppText variant="label" color={t.muted}>{label}</AppText>
      {children}
    </View>
  );
}
