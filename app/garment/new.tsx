import React, { useState } from 'react';
import { Alert, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Screen, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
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
  const [notes, setNotes] = useState('');
  const [imageUri, setImageUri] = useState<string | null>(params.imagePath ?? null);
  // A path to an already-stored original (from an import). While set, saving references it and links
  // the garment to its ingestion record; picking a new photo clears it and reverts to copy-on-save.
  const [preStoredPath, setPreStoredPath] = useState<string | null>(params.imagePath ?? null);
  const [ingestionId, setIngestionId] = useState<string | null>(params.ingestionId ?? null);
  const [saving, setSaving] = useState(false);

  async function pickImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = await ImagePicker.launchImageLibraryAsync({ quality: 0.8, mediaTypes: ImagePicker.MediaTypeOptions.Images });
    if (!res.canceled && res.assets[0]) {
      setImageUri(res.assets[0].uri);
      // A freshly chosen photo is not yet stored and no longer corresponds to the import.
      setPreStoredPath(null);
      setIngestionId(null);
    }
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
      await garments.create({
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
      });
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
        <TextField value={color} onChangeText={setColor} placeholder="e.g. navy" />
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
        <Button title={imageUri ? 'Change photo' : 'Choose photo'} variant="secondary" onPress={pickImage} style={{ marginTop: spacing.sm }} />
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
