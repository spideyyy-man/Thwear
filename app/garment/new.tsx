import React, { useCallback, useEffect, useState, useRef } from 'react';
import { AccessibilityInfo, Alert, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Field, Card, Rule, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker } from '../../src/components/ColorPicker';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { ImageService } from '../../src/services/images';
import { newId, nowIso } from '../../src/services/ids';
import { validateGarment } from '../../src/features/garments/validation';
import { PRICE_HELP, centsToPriceText, parsePriceToCents, isIsoDate, isValidCurrencyText, normalizeCurrency } from '../../src/features/garments/money';
import { cameraDenied, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { Suggestions } from '../../src/components/Suggestions';
import { Pop, flyToCloset } from '../../src/components/motion';
import { garmentLabel } from '../../src/features/garments/display';
import { toDateKey } from '../../src/features/planner/dates';

const NO_EXTRA = { size: '', pattern: '', care: '', store: '' };

export default function NewGarmentScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, ingestion, prefs, wishlist } = useDb();
  // Opened from an imported photo: only its id travels through the router (file URIs can be re-decoded
  // there). The stored original is looked up and referenced rather than copied again.
  const params = useLocalSearchParams<{ ingestionId?: string; wishId?: string }>();
  const [name, setName] = useState('');
  const [classId, setClassId] = useState<number | null>(null);
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('');
  const [notes, setNotes] = useState('');
  const [extra, setExtra] = useState(NO_EXTRA);
  // Set while turning a wishlist entry into a garment; the entry is removed once the garment is saved.
  const [wishId, setWishId] = useState<string | null>(params.wishId ?? null);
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
  const [lastAdded, setLastAdded] = useState('');
  const options = useLoad(useCallback(() => garments.filterOptions(), [garments]));
  const lastCurrency = useLoad(useCallback(() => prefs.get('last_currency'), [prefs]));

  useEffect(() => {
    if (!params.wishId) return;
    let active = true;
    wishlist
      .get(params.wishId)
      .then((w) => {
        if (!active || !w) return;
        setName(w.name);
        setClassId(w.class_id);
        setColor(w.color ?? '');
        setNotes(w.note ?? '');
        setPurchasePrice(centsToPriceText(w.price_cents, w.currency));
        setCurrency(w.currency ?? '');
        setPurchaseDate(toDateKey(new Date()));
      })
      .catch((e) => Alert.alert('Could not load the wish', e instanceof Error ? e.message : String(e)));
    return () => {
      active = false;
    };
  }, [params.wishId, wishlist]);

  const twins = useLoad(
    useCallback(() => (classId && color.trim() ? garments.similar(classId, color) : Promise.resolve([])), [garments, classId, color]),
  );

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

  const failedToPick = (e: unknown) => Alert.alert('Could not get the photo', e instanceof Error ? e.message : String(e));

  async function pickImage() {
    try {
      applyPicked(await ImagePicker.launchImageLibraryAsync({ quality: 0.9, mediaTypes: ['images'], allowsEditing: true }));
    } catch (e) {
      failedToPick(e);
    }
  }

  async function takePhoto() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      cameraDenied();
      return;
    }
    try {
      applyPicked(await ImagePicker.launchCameraAsync({ quality: 0.9, allowsEditing: true }));
    } catch (e) {
      failedToPick(e);
    }
  }

  // A photo that arrived from an import is not an edit by itself.
  const dirty = [name, color, brand, material, season, notes, purchaseDate, purchasePrice, currency, ...Object.values(extra)].some((v) => v.trim()) || classId != null || (imageUri != null && !preStoredPath);
  const allowLeave = useUnsavedGuard(dirty);

  /** Clear the form for the next garment. A photo from an import stays: it may hold several. */
  function another() {
    const label = garmentLabel({ name, color, class_id: classId });
    setLastAdded(label);
    AccessibilityInfo.announceForAccessibility?.(`${label} saved. Add the next one.`);
    setName('');
    setClassId(null);
    setColor('');
    setBrand('');
    setMaterial('');
    setSeason('');
    setNotes('');
    setExtra(NO_EXTRA);
    setPurchaseDate('');
    setPurchasePrice('');
    setCurrency('');
    if (!preStoredPath) setImageUri(null);
    setAdded((n) => n + 1);
    options.reload();
  }

  const savingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function save(addAnother = false) {
    if (savingRef.current) return;
    const check = validateGarment({ hasPhoto: imageUri != null, classId, color });
    if (!check.ok) {
      Alert.alert('Almost there', check.errors.join('\n'));
      return;
    }
    const priceCents = parsePriceToCents(purchasePrice, normalizeCurrency(currency) ?? lastCurrency.data);
    if (priceCents === 'invalid') {
      Alert.alert('Check the price', PRICE_HELP);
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
    savingRef.current = true;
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
          // A price typed without a code is in the currency used last time.
          purchase_currency: normalizeCurrency(currency) ?? (typeof priceCents === 'number' ? (lastCurrency.data ?? null) : null),
          created_at: ts,
          updated_at: ts,
        },
        { brand: brand.trim(), material: material.trim(), season: season.trim(), ...extra },
        );
      } catch (e) {
        // The row was rolled back; remove the copied photo so it is not left behind.
        if (copied) await ImageService.deleteFile(copied);
        throw e;
      }
      if (wishId) {
        // The garment is saved; a wish that fails to clear can be removed by hand.
        await wishlist.remove(wishId).catch(() => {});
        setWishId(null);
      }
      const code = normalizeCurrency(currency);
      // Only a convenience default: failing to remember it must not report the saved garment as unsaved.
      if (code) await prefs.set('last_currency', code).then(lastCurrency.reload, () => {});
      flyToCloset();
      if (addAnother) {
        another();
        return;
      }
      // Backing out while the save ran must not replace whatever screen is open now.
      if (!mounted.current) return;
      allowLeave();
      router.replace(`/garment/${id}`);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      savingRef.current = false;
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
    // A new key per saved garment starts the next one at the top, with its confirmation in view.
    <Screen
      key={added}
      scroll
      footer={
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title="Save, add next" variant="secondary" onPress={() => void save(true)} disabled={saving} style={{ flex: 1 }} />
          <Button title="Save garment" onPress={() => void save()} loading={saving} style={{ flex: 1 }} />
        </View>
      }
    >
      {added > 0 ? (
        <Pop from={0.9}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Ionicons name="checkmark-circle" size={24} color={t.success} />
            <View style={{ flex: 1, gap: spacing.xxs }}>
              <AppText variant="label" color={t.success}>{lastAdded} saved</AppText>
              <AppText variant="caption" color={t.muted} style={numeric}>{added} added so far. Add the next one, or go back when done.</AppText>
            </View>
          </Card>
        </Pop>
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
              A garment needs a photo, a category and a colour. Everything else is optional.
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
          {twins.data?.length ? (
            <View accessibilityLiveRegion="polite">
              <AppText variant="caption" color={t.muted}>
                You already own {twins.data.length} like this: {twins.data.slice(0, 3).map(garmentLabel).join(', ')}.
              </AppText>
            </View>
          ) : null}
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
          <Field label="Size">
            <TextField value={extra.size} onChangeText={(size) => setExtra((x) => ({ ...x, size }))} placeholder="e.g. M or 32" />
          </Field>
          <Field label="Pattern">
            <TextField value={extra.pattern} onChangeText={(pattern) => setExtra((x) => ({ ...x, pattern }))} placeholder="e.g. Striped" />
          </Field>
          <Field label="Care">
            <TextField value={extra.care} onChangeText={(care) => setExtra((x) => ({ ...x, care }))} placeholder="e.g. Cold wash" />
          </Field>
        </>,
      )}

      {section(
        'Purchase',
        <>
          <Field label="Bought at">
            <TextField value={extra.store} onChangeText={(store) => setExtra((x) => ({ ...x, store }))} placeholder="Shop or website" />
          </Field>
          <Field label="Purchase date">
            <TextField
              value={purchaseDate}
              onChangeText={setPurchaseDate}
              placeholder="YYYY-MM-DD"
              date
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
                <TextField value={currency} onChangeText={setCurrency} placeholder={lastCurrency.data ?? 'USD'} autoCapitalize="characters" maxLength={3} />
              </Field>
            </View>
          </View>
          <AppText variant="caption" color={t.muted} style={{ marginTop: -spacing.sm }}>
            Optional. Price and date only power cost-per-wear.
          </AppText>
        </>,
      )}

      {section('Notes', <TextField value={notes} onChangeText={setNotes} multiline placeholder="Optional" />)}
    </Screen>
  );
}
