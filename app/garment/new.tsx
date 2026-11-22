import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, Screen, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker, SEASONS } from '../../src/components/ColorPicker';
import { radius, spacing, useTheme } from '../../src/theme';
import { ImageService } from '../../src/services/images';
import { newId, nowIso } from '../../src/services/ids';

export default function NewGarmentScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  // When opened from an imported photo, these arrive as route params: the photo is already stored
  // locally, so we reference its path directly rather than copying it again.
  const params = useLocalSearchParams<{ ingestionId?: string; imagePath?: string }>();
  const [name, setName] = useState('');
  const [classId, setClassId] = useState<number | null>(null);
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('');
  const [season, setSeason] = useState('');
  const [notes, setNotes] = useState('');
  const [imageUri, setImageUri] = useState<string | null>(params.imagePath ?? null);
  // A path to an already-stored original (from an import). While set, saving references it and links
  // the garment to its ingestion record; picking a new photo clears it and reverts to copy-on-save.
  const [preStoredPath, setPreStoredPath] = useState<string | null>(params.imagePath ?? null);
  const [ingestionId, setIngestionId] = useState<string | null>(params.ingestionId ?? null);
  const [saving, setSaving] = useState(false);

  function applyPicked(res: ImagePicker.ImagePickerResult) {
    if (!res.canceled && res.assets[0]) {
      setImageUri(res.assets[0].uri);
      // A freshly chosen/captured photo is not yet stored and no longer corresponds to the import.
      setPreStoredPath(null);
      setIngestionId(null);
    }
  }

  async function pickImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    applyPicked(await ImagePicker.launchImageLibraryAsync({ quality: 0.8, mediaTypes: ImagePicker.MediaTypeOptions.Images }));
  }

  async function takePhoto() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access needed', 'Enable camera access in Settings to photograph a garment.');
      return;
    }
    applyPicked(await ImagePicker.launchCameraAsync({ quality: 0.8 }));
  }

  async function save() {
    if (name.trim().length === 0) {
      Alert.alert('Name required', 'Give this garment a name.');
      return;
    }
    setSaving(true);
    try {
      const id = newId();
      let imagePath: string | null = null;
      // Bytes of a file THIS garment copies and owns. Left null when referencing an import original —
      // that file's size is already counted against its ingestion record, so the storage total never
      // double-counts it.
      let imageBytes: number | null = null;
      if (preStoredPath) {
        // Already stored (imported original). Reference it; do not copy. The ingestion link records
        // provenance and marks the file as owned by the ingestion record, not this garment.
        imagePath = preStoredPath;
      } else if (imageUri) {
        await ImageService.ensureDirs();
        const saved = await ImageService.saveOriginal(imageUri, id);
        imagePath = saved.path;
        imageBytes = saved.bytes;
      }
      const ts = nowIso();
      await garments.createWithAttributes(
        {
          id,
          class_id: classId,
          name: name.trim(),
          color: color.trim() || null,
          notes: notes.trim() || null,
          image_path: imagePath,
          ingestion_id: preStoredPath ? ingestionId : null,
          bytes: imageBytes,
          created_at: ts,
          updated_at: ts,
        },
        { brand: brand.trim(), material: material.trim(), season: season.trim() },
      );
      router.replace(`/garment/${id}`);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen scroll>
      <Field label="Name">
        <TextField value={name} onChangeText={setName} placeholder="e.g. Navy Oxford Shirt" autoFocus />
      </Field>
      <Field label="Category">
        <ClassPicker value={classId} onChange={setClassId} />
      </Field>
      <Field label="Colour">
        <ColorPicker value={color} onChange={setColor} />
        <TextField value={color} onChangeText={setColor} placeholder="Or type a custom colour" />
      </Field>
      <Field label="Season">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {SEASONS.map((s) => (
            <Chip key={s} label={s} selected={season === s} onPress={() => setSeason((prev) => (prev === s ? '' : s))} />
          ))}
        </View>
      </Field>
      <Field label="Brand">
        <TextField value={brand} onChangeText={setBrand} placeholder="Optional, e.g. Uniqlo" />
      </Field>
      <Field label="Material">
        <TextField value={material} onChangeText={setMaterial} placeholder="Optional, e.g. Cotton" />
      </Field>
      <Field label="Notes">
        <TextField value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
      </Field>
      <Field label="Photo (optional)">
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={{ width: '100%', height: 220, borderRadius: radius.md }} contentFit="cover" />
        ) : (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xl }}>
            <AppText variant="body" color={t.muted}>No photo</AppText>
          </Card>
        )}
        <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm }}>
          <Button title={imageUri ? 'Change' : 'Choose'} variant="secondary" onPress={pickImage} style={{ flex: 1 }} />
          <Button title="Camera" variant="secondary" onPress={takePhoto} style={{ flex: 1 }} />
        </View>
      </Field>

      <Button title="Save garment" onPress={save} loading={saving} />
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
