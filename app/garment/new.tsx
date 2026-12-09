import React, { useCallback, useEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Rule, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker } from '../../src/components/ColorPicker';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { ImageService } from '../../src/services/images';
import { newId, nowIso } from '../../src/services/ids';
import { validateGarment } from '../../src/features/garments/validation';
import { parsePriceToCents, isIsoDate, isValidCurrencyText, normalizeCurrency } from '../../src/features/garments/money';
import { useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { Suggestions } from '../../src/components/Suggestions';
import { flyToCloset } from '../../src/components/motion';

export default function NewGarmentScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, ingestion } = useDb();
  // Opened from an imported photo: only its id travels through the router (file URIs can be re-decoded
  // there). The stored original is looked up and referenced rather than copied again.
  const params = useLocalSearchParams<{ ingestionId?: string }>();
  const [name, setName] = useState('');
  const [classId, setClassId] = useState<number | null>(null);
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('');
  const [notes, setNotes] = useState('');
  const [season, setSeason] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [purchasePrice, setPurchasePrice] = useState('');
  const [currency, setCurrency] = useState('');
  const [imageUri, setImageUri] = useState<string | null>(null);
  // A path to an already-stored original (from an import). While set, saving references it and links
  // the garment to its ingestion record; picking a new photo clears it and reverts to copy-on-save.
  const [preStoredPath, setPreStoredPath] = useState<string | null>(null);
  const [ingestionId, setIngestionId] = useState<string | null>(params.ingestionId ?? null);
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState(0);
  const options = useLoad(useCallback(() => garments.filterOptions(), [garments]));

  useEffect(() => {
    if (!params.ingestionId) return;
    let active = true;
    ingestion
      .getById(params.ingestionId)
      .then((rec) => {
        if (!active || !rec) return;
        setImageUri(rec.original_path);
        setPreStoredPath(rec.original_path);
      })
      .catch((e) => Alert.alert('Could not load the photo', e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [params.ingestionId, ingestion]);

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
    if (!perm.granted) {
      Alert.alert('Photo access needed', 'Enable photo access in Settings to choose a picture.');
      return;
    }
    applyPicked(await ImagePicker.launchImageLibraryAsync({ quality: 0.9, mediaTypes: ['images'], allowsEditing: true }));
  }

  async function takePhoto() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access needed', 'Enable camera access in Settings to photograph a garment.');
      return;
    }
    applyPicked(await ImagePicker.launchCameraAsync({ quality: 0.9, allowsEditing: true }));
  }

  // A photo that arrived from an import is not an edit by itself.
  const dirty = [name, color, brand, material, season, notes, purchaseDate, purchasePrice, currency].some((v) => v.trim()) || classId != null || (imageUri != null && !preStoredPath);
  const allowLeave = useUnsavedGuard(dirty);

  /** Clear the form for the next garment. A photo from an import stays: it may hold several. */
  function another() {
    setName('');
    setClassId(null);
    setColor('');
    setBrand('');
    setMaterial('');
    setSeason('');
    setNotes('');
    setPurchaseDate('');
    setPurchasePrice('');
    setCurrency('');
    if (!preStoredPath) setImageUri(null);
    setAdded((n) => n + 1);
    options.reload();
  }

  async function save(addAnother = false) {
    if (saving) return;
    const check = validateGarment({ hasPhoto: imageUri != null, classId, color });
    if (!check.ok) {
      Alert.alert('Almost there', check.errors.join('\n'));
      return;
    }
    const priceCents = parsePriceToCents(purchasePrice);
    if (priceCents === 'invalid') {
      Alert.alert('Check the price', 'Enter the purchase price as a number, e.g. 49.99.');
      return;
    }
    if (purchaseDate.trim() && !isIsoDate(purchaseDate)) {
      Alert.alert('Check the date', 'Enter the purchase date as YYYY-MM-DD.');
      return;
    }
    if (!isValidCurrencyText(currency)) {
      Alert.alert('Check the currency', 'Enter the currency as a three-letter code, e.g. USD.');
      return;
    }
    setSaving(true);
    try {
      const id = newId();
      let copied: string | null = null;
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
        copied = saved.path;
        imageBytes = saved.bytes;
      }
      const ts = nowIso();
      try {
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
          purchase_date: purchaseDate.trim() || null,
          purchase_price_cents: typeof priceCents === 'number' ? priceCents : null,
          purchase_currency: normalizeCurrency(currency),
          created_at: ts,
          updated_at: ts,
        },
        { brand: brand.trim(), material: material.trim(), season: season.trim() },
        );
      } catch (e) {
        // The row was rolled back; remove the copied photo so it is not left behind.
        if (copied) await ImageService.deleteFile(copied);
        throw e;
      }
      flyToCloset();
      if (addAnother) {
        another();
        return;
      }
      allowLeave();
      router.replace(`/garment/${id}`);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  const section = (title: string, children: React.ReactNode) => (
    <View style={{ gap: spacing.md }}>
      <SectionHeader title={title} />
      <Rule />
      <View style={{ gap: spacing.lg }}>{children}</View>
    </View>
  );

  return (
    <Screen scroll>
      {added > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <AppText variant="label" color={t.success} style={numeric}>
            {added} garment{added === 1 ? '' : 's'} saved
          </AppText>
          <AppText variant="caption" color={t.muted}>Add the next one, or go back when done.</AppText>
          <Rule />
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        {imageUri ? (
          <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.lg, overflow: 'hidden' }}>
            <Image
              source={{ uri: imageUri }}
              style={{ width: '100%', aspectRatio: 3 / 4, backgroundColor: t.bgElevated }}
              contentFit="contain"
            />
          </View>
        ) : (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <AppText variant="heading" color={t.muted} header>No photo yet</AppText>
            <AppText variant="caption" color={t.muted} style={{ textAlign: 'center' }}>
              A photo is what you see in the closet. You can add one now or later.
            </AppText>
          </Card>
        )}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title={imageUri ? 'Change' : 'Choose'} variant="secondary" onPress={pickImage} style={{ flex: 1 }} />
          <Button title="Camera" variant="secondary" onPress={takePhoto} style={{ flex: 1 }} />
        </View>
      </View>

      {section(
        'Garment',
        <>
          <Field label="Category">
            <ClassPicker value={classId} onChange={setClassId} />
          </Field>
          <Field label="Colour">
            <ColorPicker value={color} onChange={setColor} />
            <TextField value={color} onChangeText={setColor} placeholder="Or type a custom colour" />
          </Field>
          <Field label="Name">
            <TextField value={name} onChangeText={setName} placeholder="e.g. Navy Oxford Shirt" />
          </Field>
        </>,
      )}

      {section(
        'Fabric and fit',
        <>
          <Field label="Brand">
            <TextField value={brand} onChangeText={setBrand} placeholder="e.g. Uniqlo" />
            <Suggestions value={brand} options={options.data?.brands ?? []} onPick={setBrand} />
          </Field>
          <Field label="Material">
            <TextField value={material} onChangeText={setMaterial} placeholder="e.g. Cotton" />
            <Suggestions value={material} options={options.data?.materials ?? []} onPick={setMaterial} />
          </Field>
          <Field label="Season">
            <TextField value={season} onChangeText={setSeason} placeholder="e.g. Summer" />
          </Field>
        </>,
      )}

      {section(
        'Purchase',
        <>
          <Field label="Purchase date">
            <TextField
              value={purchaseDate}
              onChangeText={setPurchaseDate}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
              autoCapitalize="none"
            />
          </Field>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 2 }}>
              <Field label="Price paid">
                <TextField value={purchasePrice} onChangeText={setPurchasePrice} placeholder="49.99" keyboardType="decimal-pad" />
              </Field>
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Currency">
                <TextField value={currency} onChangeText={setCurrency} placeholder="USD" autoCapitalize="characters" maxLength={3} />
              </Field>
            </View>
          </View>
          <AppText variant="caption" color={t.muted} style={{ marginTop: -spacing.sm }}>
            Optional. Price and date only power cost-per-wear.
          </AppText>
        </>,
      )}

      {section('Notes', <TextField value={notes} onChangeText={setNotes} multiline placeholder="Optional" />)}

      <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
        <Button title="Save garment" onPress={() => void save()} loading={saving} />
        <Button title="Save and add another" variant="secondary" onPress={() => void save(true)} disabled={saving} />
      </View>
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
