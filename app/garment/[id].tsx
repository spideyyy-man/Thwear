import React, { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Field, Chip, EmptyState, LoadingView, Rule, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { ClassPicker } from '../../src/components/ClassPicker';
import { ColorPicker } from '../../src/components/ColorPicker';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { CropModal } from '../../src/components/CropModal';
import { Suggestions } from '../../src/components/Suggestions';
import { useUndo } from '../../src/components/Undo';
import { LoadError, cancelEdit, confirmDestructive, useAction, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { newId, nowIso } from '../../src/services/ids';
import { ImageService } from '../../src/services/images';
import { garmentLabel, laundryAgeDays } from '../../src/features/garments/display';
import { launderWorn } from '../../src/features/garments/laundry';
import type { GarmentAttributes } from '../../src/features/garments/repository';
import { RETIRE_REASONS } from '../../src/features/garments/types';
import { formatDay, toDateKey } from '../../src/features/planner/dates';
import { garmentEditChanges, garmentEditForm, validateGarmentEdit, type GarmentEditForm } from '../../src/features/garments/edit';
import { costPerWearCents, formatIsoDate, formatMoney } from '../../src/features/garments/money';
import { snapshotGarments } from '../../src/features/undo/snapshot';
import { classById, prettyName } from '../../src/taxonomy/taxonomy';

export default function GarmentDetailScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { db, garments, planner, prefs } = useDb();
  const [retiring, setRetiring] = useState(false);
  const undo = useUndo();
  // null = viewing. While editing it holds the unsaved values.
  const [form, setForm] = useState<GarmentEditForm | null>(null);
  const { busy, run } = useAction();
  const [cropping, setCropping] = useState(false);

  const fetcher = useCallback(async () => {
    const row = await garments.getById(id);
    if (!row) return { row: null, attrs: {}, wears: 0, lastWorn: null as string | null, brands: [] as string[], materials: [] as string[] };
    const attrs = await garments.getAttributes(id);
    const [worn, last] = await Promise.all([
      db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM wear_log_garments WHERE garment_id = ?', [id]),
      db.getFirstAsync<{ d: string | null }>(
        'SELECT MAX(w.date) AS d FROM wear_log w JOIN wear_log_garments wg ON wg.wear_id = w.id WHERE wg.garment_id = ?',
        [id],
      ),
    ]);
    const { brands, materials } = await garments.filterOptions();
    return { row, attrs, wears: worn?.n ?? 0, lastWorn: last?.d ?? null, brands, materials };
  }, [db, garments, id]);
  const { data, error, reload } = useLoad(fetcher);

  const initial: GarmentEditForm | null = data?.row ? garmentEditForm(data.row, data.attrs) : null;
  const changes = initial && form ? garmentEditChanges(initial, form) : null;
  const dirty = !!changes && Object.keys(changes.patch).length + Object.keys(changes.attrs).length > 0;
  const allowLeave = useUnsavedGuard(dirty);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;
  const g = data.row;
  if (!g || !initial) {
    return (
      <Screen>
        <EmptyState icon="shirt-outline" title="Garment not found" message="It may have been deleted." action={<Button title="Back" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  const attrs = data.attrs as GarmentAttributes;
  const set = (patch: Partial<GarmentEditForm>) => setForm((v) => (v ? { ...v, ...patch } : v));

  function save() {
    if (!changes || !form) return;
    if (!dirty) {
      setForm(null);
      return;
    }
    const check = validateGarmentEdit(changes, form);
    if (!check.ok) {
      Alert.alert('Almost there', check.errors.join('\n'));
      return;
    }
    void run(async () => {
      // A price typed without a code is in the currency used last time, as when adding.
      const patch = { ...changes.patch };
      if (patch.purchase_price_cents != null && !form.currency.trim()) patch.purchase_currency = await prefs.get('last_currency');
      await garments.updateWithAttributes(id, patch, changes.attrs, nowIso());
      setForm(null);
      reload();
    }, 'Could not save');
  }

  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      reload();
    }, 'Could not save');

  /** Store the new file first, then repoint the row, then drop the old file. A failure keeps the old photo. */
  async function applyPhoto(makeCopy: () => Promise<{ path: string; bytes: number | null }>) {
    const saved = await makeCopy();
    let orphan: string | null;
    try {
      ({ orphanImagePath: orphan } = await garments.replaceImage(id, saved.path, saved.bytes, nowIso()));
    } catch (e) {
      await ImageService.deleteFile(saved.path);
      throw e;
    }
    if (orphan) await ImageService.deleteFile(orphan);
    reload();
  }

  const replacePhoto = (source: 'library' | 'camera') =>
    run(async () => {
      if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert('Permission needed', 'Allow camera access in Settings to change the photo.');
        return;
      }
      const options: ImagePicker.ImagePickerOptions = { quality: 0.9, mediaTypes: ['images'], allowsEditing: true };
      const result =
        source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      const uri = result.canceled ? null : result.assets[0]?.uri;
      if (!uri) return;
      await applyPhoto(async () => {
        await ImageService.ensureDirs();
        return ImageService.saveOriginal(uri, newId());
      });
    }, 'Could not change the photo');

  const rotate = () => run(() => applyPhoto(() => ImageService.rotate(g.image_path!, newId())), 'Could not rotate the photo');

  const remove = () =>
    confirmDestructive('Delete garment', `Delete “${garmentLabel(g)}”? It is also removed from outfits and wear history.`, 'Delete', () =>
      void run(async () => {
        const restore = await snapshotGarments(db, [id]);
        const { orphanImagePath } = await garments.removeWithImage(id);
        undo.offer({
          message: `Deleted ${garmentLabel(g)}`,
          undo: restore,
          commit: async () => {
            if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
          },
        });
        allowLeave();
        router.back();
      }, 'Could not delete'),
    );

  // A hairline frame keeps the photograph reading as a plate on the page rather than a floating blob.
  const photo = (
    <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.lg, overflow: 'hidden' }}>
      <GarmentThumb uri={g.image_path} full fit="contain" iconSize={48} label={`Photo of ${garmentLabel(g)}`} style={{ aspectRatio: 3 / 4, borderRadius: 0 }} />
    </View>
  );

  const woreToday = () =>
    void change(async () => {
      const today = toDateKey(new Date());
      await planner.addToDay(today, id, nowIso());
      await launderWorn({ prefs, planner, garments }, today, today, nowIso(), [id]);
      Alert.alert('Recorded', 'Added to today.');
    });

  /** Create an editable copy of this garment and open it. Shares the photo; nothing is copied on disk. */
  const duplicate = () =>
    void run(async () => {
      const id2 = newId();
      const created = await garments.duplicate(id, id2, nowIso());
      if (!created) {
        Alert.alert('Could not duplicate', 'This garment no longer exists.');
        return;
      }
      router.push(`/garment/${created}`);
    }, 'Could not duplicate');

  if (!form) {
    const status = g.in_laundry ? 'laundry' : g.available ? 'available' : 'unavailable';
    const setStatus = (next: typeof status) =>
      void change(() => (next === 'laundry' ? garments.setLaundryMany([id], nowIso()) : garments.setAvailable(id, next === 'available', nowIso())));
    const category = g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised';
    const perWear = costPerWearCents(g.purchase_price_cents, data.wears);
    const laundryDays = laundryAgeDays(g.laundry_since);
    const laundryText = g.in_laundry
      ? g.laundry_since
        ? `Since ${formatDay(toDateKey(new Date(g.laundry_since)))} · ${laundryDays ?? 0} day${laundryDays === 1 ? '' : 's'}`
        : 'Yes'
      : null;
    const details: [string, string | null | undefined][] = [
      ['Colour', g.color], ['Brand', attrs.brand], ['Material', attrs.material], ['Season', attrs.season],
      ['Size', attrs.size], ['Pattern', attrs.pattern], ['Care', attrs.care], ['Bought at', attrs.store],
      ['Bought', formatIsoDate(g.purchase_date)],
      ['Price', formatMoney(g.purchase_price_cents, g.purchase_currency)],
      ['Worn', data.wears === 0 ? 'Never worn' : `${data.wears} time${data.wears === 1 ? '' : 's'}`],
      ['Last worn', formatIsoDate(data.lastWorn)],
      ['Cost per wear', perWear == null ? null : formatMoney(perWear, g.purchase_currency)],
      ['In laundry', laundryText],
      ['Retired', g.retired_at ? `${g.retired_reason ?? 'Retired'} on ${new Date(g.retired_at).toLocaleDateString()}` : null],
      ['Notes', g.notes],
      ['Added', new Date(g.created_at).toLocaleDateString()],
      ['Updated', new Date(g.updated_at).toLocaleDateString()],
    ].filter(([, v]) => v) as [string, string][];
    return (
      <Screen scroll>
        {photo}

        <View style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
            <View style={{ flex: 1, gap: spacing.xxs }}>
              <AppText variant="eyebrow" color={t.muted}>{category}</AppText>
              <AppText variant="title" header>{garmentLabel(g)}</AppText>
            </View>
            <Pressable
              onPress={() => void change(() => garments.setFavorite(id, !g.favorite, nowIso()))}
              accessibilityRole="button"
              accessibilityLabel={g.favorite ? 'Remove from favourites' : 'Add to favourites'}
              accessibilityState={{ selected: !!g.favorite }}
              hitSlop={8}
              style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.sm }}
            >
              <Ionicons name={g.favorite ? 'heart' : 'heart-outline'} size={25} color={t.accent} />
            </Pressable>
          </View>
          <Rule />
          {g.retired_at ? (
            <AppText variant="caption" color={t.muted}>No longer in your wardrobe. Its history is kept.</AppText>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              <Chip label="Available" selected={status === 'available'} onPress={() => setStatus('available')} />
              <Chip label="In laundry" selected={status === 'laundry'} onPress={() => setStatus('laundry')} />
              <Chip label="Unavailable" selected={status === 'unavailable'} onPress={() => setStatus('unavailable')} />
            </View>
          )}
        </View>

        <View>
          {details.map(([label, value], i) => (
            <View key={label}>
              {i > 0 ? <Rule /> : null}
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.lg, paddingVertical: spacing.md }}>
                <AppText variant="caption" color={t.muted} style={{ width: 84 }}>{label}</AppText>
                <AppText variant="body" style={[numeric, { flex: 1 }]}>{value}</AppText>
              </View>
            </View>
          ))}
        </View>

        <View style={{ gap: spacing.sm }}>
          {g.retired_at ? (
            <Button title="Return to wardrobe" onPress={() => void change(() => garments.unretire(id, nowIso()))} disabled={busy} />
          ) : (
            <Button title="Wore it today" onPress={woreToday} disabled={busy} />
          )}
          <Button title="Edit" variant="secondary" onPress={() => setForm(initial)} />
          <Button title="View in 3D" variant="secondary" onPress={() => router.push(`/studio?garment=${id}` as Href)} />
          <Button title="Duplicate garment" variant="secondary" onPress={duplicate} disabled={busy} />
          {g.retired_at ? null : retiring ? (
            <View style={{ gap: spacing.sm }}>
              <AppText variant="label" color={t.muted}>Why is it leaving?</AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
                {RETIRE_REASONS.map((reason) => (
                  <Chip
                    key={reason}
                    label={reason}
                    selected={false}
                    onPress={() => {
                      setRetiring(false);
                      void change(() => garments.retire(id, reason, nowIso()));
                    }}
                  />
                ))}
                <Chip label="Keep it" selected={false} onPress={() => setRetiring(false)} />
              </View>
            </View>
          ) : (
            <Button title="Retire (sold or donated)" variant="ghost" onPress={() => setRetiring(true)} disabled={busy} />
          )}
          <Button title="Delete garment" variant="ghost" onPress={remove} disabled={busy} />
        </View>
      </Screen>
    );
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
      {photo}

      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title="Library" variant="secondary" disabled={busy} onPress={() => void replacePhoto('library')} style={{ flex: 1 }} />
          <Button title="Camera" variant="secondary" disabled={busy} onPress={() => void replacePhoto('camera')} style={{ flex: 1 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button title="Rotate" variant="secondary" disabled={busy || !g.image_path} onPress={() => void rotate()} style={{ flex: 1 }} />
          <Button title="Crop" variant="secondary" disabled={busy || !g.image_path} onPress={() => setCropping(true)} style={{ flex: 1 }} />
        </View>
      </View>
      {g.image_path ? (
        <CropModal
          uri={g.image_path}
          visible={cropping}
          onClose={() => setCropping(false)}
          onApply={(trim) => void run(() => applyPhoto(() => ImageService.crop(g.image_path!, trim, newId())), 'Could not crop the photo')}
        />
      ) : null}

      {section(
        'Garment',
        <>
          <Field label="Category"><ClassPicker value={form.classId} onChange={(classId) => set({ classId })} /></Field>
          <Field label="Colour">
            <ColorPicker value={form.color} onChange={(color) => set({ color })} />
            <TextField value={form.color} onChangeText={(color) => set({ color })} placeholder="Or type a custom colour" />
          </Field>
          <Field label="Name"><TextField label="Name" value={form.name} onChangeText={(name) => set({ name })} placeholder="Optional" /></Field>
        </>,
      )}

      {section(
        'Fabric and fit',
        <>
          <Field label="Brand">
            <TextField label="Brand" value={form.brand} onChangeText={(brand) => set({ brand })} placeholder="Optional" />
            <Suggestions value={form.brand} options={data.brands} onPick={(brand) => set({ brand })} />
          </Field>
          <Field label="Material">
            <TextField label="Material" value={form.material} onChangeText={(material) => set({ material })} placeholder="Optional" />
            <Suggestions value={form.material} options={data.materials} onPick={(material) => set({ material })} />
          </Field>
          <Field label="Season"><TextField label="Season" value={form.season} onChangeText={(season) => set({ season })} placeholder="Optional" /></Field>
          <Field label="Size"><TextField label="Size" value={form.size} onChangeText={(size) => set({ size })} placeholder="e.g. M or 32" /></Field>
          <Field label="Pattern"><TextField label="Pattern" value={form.pattern} onChangeText={(pattern) => set({ pattern })} placeholder="e.g. Striped" /></Field>
          <Field label="Care"><TextField label="Care" value={form.care} onChangeText={(care) => set({ care })} placeholder="e.g. Cold wash, do not tumble dry" /></Field>
        </>,
      )}

      {section(
        'Purchase',
        <>
          <Field label="Bought at"><TextField label="Bought at" value={form.store} onChangeText={(store) => set({ store })} placeholder="Shop or website" /></Field>
          <Field label="Purchase date">
            <TextField
              label="Purchase date"
              value={form.purchaseDate}
              onChangeText={(purchaseDate) => set({ purchaseDate })}
              placeholder="YYYY-MM-DD"
              date
            />
          </Field>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 2, gap: spacing.sm }}>
              <AppText variant="label" color={t.muted}>Price paid</AppText>
              <TextField
                label="Price paid"
                value={form.purchasePrice}
                onChangeText={(purchasePrice) => set({ purchasePrice })}
                placeholder="49.99"
                keyboardType="decimal-pad"
              />
            </View>
            <View style={{ flex: 1, gap: spacing.sm }}>
              <AppText variant="label" color={t.muted}>Currency</AppText>
              <TextField
                label="Currency"
                value={form.currency}
                onChangeText={(currency) => set({ currency })}
                placeholder="USD"
                autoCapitalize="characters"
                maxLength={3}
              />
            </View>
          </View>
        </>,
      )}

      {section('Notes', <TextField label="Notes" value={form.notes} onChangeText={(notes) => set({ notes })} multiline placeholder="Optional" />)}

      <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
        <Button title="Save changes" onPress={save} loading={busy} />
        <Button title="Cancel" variant="ghost" onPress={() => cancelEdit(dirty, () => setForm(null))} />
      </View>
    </Screen>
  );
}
