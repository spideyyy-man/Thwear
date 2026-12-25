import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, View } from 'react-native';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useUndo } from '../../src/components/Undo';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Field, EmptyState, LoadingView, Rule, Screen, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker } from '../../src/components/ColorPicker';
import { Suggestions } from '../../src/components/Suggestions';
import { FadeIn, flyToCloset } from '../../src/components/motion';
import { LoadError, confirmDestructive, errorText, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { newId, nowIso } from '../../src/services/ids';
import { ImageService } from '../../src/services/images';
import { validateGarment } from '../../src/features/garments/validation';
import { garmentLabel } from '../../src/features/garments/display';
import type { IngestionListItem } from '../../src/features/ingestion/types';

/**
 * Finish-your-import queue: one imported photo at a time, with only the two fields a garment cannot
 * be without (category and colour). Everything else is optional and can be filled in later from the
 * garment itself, so a batch of photos is quick to clear instead of a full form each.
 *
 * The photo is REFERENCED, never copied: the garment points at the import original and links to its
 * ingestion record, exactly as the single-photo flow does.
 */
export default function ImportQueueScreen() {
  const t = useTheme();
  const router = useRouter();
  const undo = useUndo();
  const { garments, ingestion } = useDb();

  const [queue, setQueue] = useState<IngestionListItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const [saving, setSaving] = useState(false);

  const [classId, setClassId] = useState<number | null>(null);
  const [color, setColor] = useState('');
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [material, setMaterial] = useState('');

  const options = useLoad(useCallback(() => garments.filterOptions(), [garments]));
  const twins = useLoad(
    useCallback(() => (classId && color.trim() ? garments.similar(classId, color) : Promise.resolve([])), [garments, classId, color]),
  );
  // What the previous garment was, so a batch of similar clothes is not typed over and over.
  const [last, setLast] = useState<{ classId: number | null; color: string; brand: string; material: string } | null>(null);
  const sameAsLast = () => {
    if (!last) return;
    setClassId(last.classId);
    setColor(last.color);
    setBrand(last.brand);
    setMaterial(last.material);
  };

  const load = useCallback(() => {
    let active = true;
    setLoadError(null);
    ingestion.listWithoutGarment().then(
      (rows) => {
        if (active) setQueue(rows);
      },
      (e) => {
        if (active) setLoadError(errorText(e));
      },
    );
    return () => {
      active = false;
    };
  }, [ingestion]);

  useFocusEffect(load);

  const current = queue?.[0];
  const currentId = current?.id;
  const remaining = queue?.length ?? 0;

  // A fresh photo starts with a blank form. Advances (save or skip) and focus reloads both land here.
  useEffect(() => {
    setClassId(null);
    setColor('');
    setName('');
    setBrand('');
    setMaterial('');
  }, [currentId]);

  const dirty = classId != null || [color, name, brand, material].some((v) => v.trim().length > 0);
  // Guards the back button while a photo is half-filled. Saving never navigates — it advances the
  // queue — so the guard is never bypassed and still protects the next photo.
  useUnsavedGuard(dirty);

  function next() {
    // Rotate the current photo to the back of the queue: skipping is "not now", not "never".
    setQueue((prev) => (prev && prev.length > 1 ? [...prev.slice(1), prev[0]!] : prev));
  }

  function skip() {
    if (!dirty) {
      next();
      return;
    }
    Alert.alert('Skip this photo?', 'What you typed will not be saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Skip', style: 'destructive', onPress: next },
    ]);
  }

  const savingRef = useRef(false);

  function removePhoto() {
    if (!current) return;
    const { id } = current;
    confirmDestructive('Remove this photo', 'It is deleted from your imported photos. This cannot be undone.', 'Remove', () => {
      void (async () => {
        try {
          undo.flush();
          const { orphanImagePath } = await ingestion.deleteImport(id);
          if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
          setQueue((prev) => (prev ?? []).filter((r) => r.id !== id));
        } catch (e) {
          Alert.alert('Could not remove it', errorText(e));
        }
      })();
    });
  }

  async function save() {
    if (!current || saving || savingRef.current) return;
    const check = validateGarment({ hasPhoto: true, classId, color });
    if (!check.ok) {
      Alert.alert('Almost there', check.errors.join('\n'));
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const ts = nowIso();
      await garments.createWithAttributes(
        {
          id: newId(),
          class_id: classId,
          name: name.trim(),
          color: color.trim(),
          notes: null,
          image_path: current.original_path,
          ingestion_id: current.id,
          // Referenced, not owned: the original's bytes stay counted against the ingestion record.
          bytes: null,
          available: 1,
          purchase_date: null,
          purchase_price_cents: null,
          purchase_currency: null,
          created_at: ts,
          updated_at: ts,
        },
        { brand: brand.trim(), material: material.trim() },
      );
      setSaved((n) => n + 1);
      setLast({ classId, color, brand, material });
      setQueue((prev) => (prev ?? []).filter((r) => r.id !== current.id));
      options.reload();
      flyToCloset();
      AccessibilityInfo.announceForAccessibility?.(remaining > 1 ? `Garment added. ${remaining - 1} to go.` : 'Garment added. Import finished.');
    } catch (e) {
      Alert.alert('Could not save', errorText(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <Screen>
        <LoadError message={loadError} onRetry={load} />
      </Screen>
    );
  }
  if (queue === null) return <LoadingView />;

  if (!current) {
    return (
      <Screen>
        <EmptyState
          icon="checkmark-done-outline"
          title={saved > 0 ? 'Import finished' : 'Nothing to add'}
          message={
            saved > 0
              ? `${saved} garment${saved === 1 ? '' : 's'} added. Every imported photo now has a garment.`
              : 'Every imported photo already has a garment in your closet.'
          }
          action={
            <View style={{ gap: spacing.sm }}>
              <Button title="Go to closet" onPress={() => router.dismissTo('/closet')} />
              <Button title="Add more photos" variant="secondary" onPress={() => router.replace('/ingest')} />
            </View>
          }
        />
      </Screen>
    );
  }

  return (
    <Screen
      key={current.id} // each photo starts at the top of the page
      scroll
      footer={<Button title={remaining > 1 ? 'Save and next' : 'Save garment'} onPress={() => void save()} loading={saving} />}
    >
      <View style={{ gap: spacing.sm }}>
        <AppText variant="caption" color={t.muted} style={numeric}>
          {`${saved} added, ${remaining} to go`}
        </AppText>
        <AppText variant="caption" color={t.muted}>
          Category and colour are all a garment needs. Add the rest later if you want.
        </AppText>
        <Rule />
      </View>

      <FadeIn style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: t.bgElevated }}>
        <Image source={{ uri: current.original_path }} style={{ width: '100%', height: 260 }} contentFit="contain" />
      </FadeIn>

      <View style={{ gap: spacing.lg }}>
        {last && !dirty ? <Button title="Same as last" variant="secondary" onPress={sameAsLast} /> : null}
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
          <TextField value={name} onChangeText={setName} placeholder="Optional, e.g. Navy Oxford Shirt" />
        </Field>
        <Field label="Brand">
          <TextField value={brand} onChangeText={setBrand} placeholder="Optional" />
          <Suggestions value={brand} options={options.data?.brands ?? []} onPick={setBrand} />
        </Field>
        <Field label="Material">
          <TextField value={material} onChangeText={setMaterial} placeholder="Optional" />
          <Suggestions value={material} options={options.data?.materials ?? []} onPick={setMaterial} />
        </Field>
      </View>

      <View style={{ gap: spacing.sm, marginTop: spacing.xs }}>
        {remaining > 1 ? (
          <>
            <Button title="Skip for now" variant="secondary" onPress={skip} disabled={saving} />
            <AppText variant="caption" color={t.muted} style={{ textAlign: 'center' }}>
              Skipping moves this photo to the end of the queue.
            </AppText>
          </>
        ) : null}
        <Button title="Remove photo" variant="ghost" onPress={removePhoto} disabled={saving} />
      </View>
    </Screen>
  );
}
