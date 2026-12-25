import React, { useCallback, useState } from 'react';
import { AccessibilityInfo, Alert, Share, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { serialQueue } from '../../src/db/serialize';
import { useDb } from '../../src/providers/DatabaseProvider';
import { ActionRow, AppText, Badge, Button, Card, Chip, EmptyState, LoadingView, Rule, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { GarmentPicker } from '../../src/components/GarmentPicker';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { OutfitItems } from '../../src/components/OutfitItems';
import { Pop } from '../../src/components/motion';
import { useSharePicture } from '../../src/components/useSharePicture';
import { recordWear } from '../../src/features/planner/record';
import { cameraDenied, cancelEdit, LoadError, confirmDestructive, errorText, useAction, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { newId, nowIso } from '../../src/services/ids';
import { ImageService } from '../../src/services/images';
import { OCCASIONS, OUTFIT_NAME_MAX } from '../../src/features/outfits/validation';
import { outfitShareText } from '../../src/features/outfits/share';
import { useUndo } from '../../src/components/Undo';
import { snapshotOutfit } from '../../src/features/undo/snapshot';
import { formatDay, toDateKey } from '../../src/features/planner/dates';

export default function OutfitDetailScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { db, outfits, garments, planner, collections, packing, prefs } = useDb();
  const undo = useUndo();
  const [newCollection, setNewCollection] = useState('');
  const [form, setForm] = useState<{ name: string; notes: string; occasion: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const { busy, run } = useAction();
  const [adds] = useState(serialQueue);
  const picture = useSharePicture();

  const fetcher = useCallback(async () => {
    const day = toDateKey(new Date());
    const [outfit, all, history, groups, memberOf, lists, [todayPlan]] = await Promise.all([
      outfits.getWithGarments(id), garments.list(-1), planner.history(-1), collections.list(), collections.idsForOutfit(id), packing.list(), planner.plansBetween(day, day),
    ]);
    const todayWear = history.find((w) => w.date === day);
    return { outfit, all, groups, memberOf, lists, todayWear, todayPlan, lastWorn: history.find((w) => w.outfit_id === id)?.date ?? null };
  }, [id, outfits, garments, planner, collections, packing]);
  const { data, error, reload } = useLoad(fetcher);
  const stored = data?.outfit;
  const allowLeave = useUnsavedGuard(
    !!form && !!stored && (form.name !== stored.name || form.notes !== (stored.notes ?? '') || form.occasion !== (stored.occasion ?? '')),
  );

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;
  const { outfit, all, lastWorn, todayWear, todayPlan } = data;
  if (!outfit) {
    return (
      <Screen>
        <EmptyState icon="albums-outline" title="Outfit not found" message="It may have been deleted." action={<Button title="Back" onPress={() => router.back()} />} />
      </Screen>
    );
  }
  const ids = outfit.garments.map((g) => g.id);
  const today = toDateKey(new Date());
  const wornNow = todayWear?.outfit_id === id;

  /** Every change is applied then re-read, so the screen always shows what is stored. */
  const change = (action: () => Promise<unknown>) =>
    run(async () => {
      await action();
      reload();
    }, 'Could not save the change');

  function remove(gid: string) {
    if (ids.length <= 2) {
      Alert.alert('Keep at least two', 'Add another garment first, or delete the whole outfit.');
      return;
    }
    confirmDestructive('Remove garment', 'Remove this garment from the outfit?', 'Remove', () =>
      void change(() => outfits.removeGarment(id, gid, nowIso())),
    );
  }

  function toggle(gid: string) {
    if (ids.includes(gid)) remove(gid);
    // Queued rather than ignored while busy, so tapping several clothes quickly loses none.
    else void adds(() => outfits.addGarment(id, gid, nowIso())).then(reload, (e) => Alert.alert('Could not add it', errorText(e)));
  }

  function wornToday() {
    const record = () =>
      void change(async () => {
        // Recording the same outfit again must not rebuild the day and drop pieces added with "Wore it today".
        await recordWear({ prefs, planner, garments }, today, today, nowIso(), () =>
          planner.markWorn(today, id, todayWear?.note ?? null, nowIso(), { replace: todayWear?.outfit_id !== id }));
        AccessibilityInfo.announceForAccessibility?.('Marked as worn today');
      });
    if (todayWear && todayWear.outfit_id !== id) {
      confirmDestructive('Replace today’s record?', `Today is recorded as “${todayWear.outfit_name}”.`, 'Replace', record);
    } else record();
  }

  function planToday() {
    const plan = () =>
      void change(async () => {
        await planner.setPlan(today, id, nowIso());
        Alert.alert('Planned', 'This outfit is planned for today.');
      });
    if (todayPlan && todayPlan.outfit_id !== id) {
      confirmDestructive('Replace today’s plan?', `Today is planned as “${todayPlan.outfit_name}”.`, 'Replace', plan);
    } else plan();
  }

  function saveDetails() {
    if (!form) return;
    const name = form.name.trim();
    if (!name || name.length > OUTFIT_NAME_MAX) {
      Alert.alert('Check the name', `Give the outfit a name of up to ${OUTFIT_NAME_MAX} characters.`);
      return;
    }
    void change(async () => {
      await outfits.updateMeta(id, name, form.notes.trim() || null, form.occasion || null, nowIso());
      setForm(null);
    });
  }

  /** Store the new file first, then repoint the row. The old file stays until Undo is no longer offered. */
  async function applyPhoto(makeCopy: () => Promise<{ path: string; bytes: number | null }>) {
    const saved = await makeCopy();
    try {
      await swapPhoto(saved.path, 'Photo changed');
    } catch (e) {
      await ImageService.deleteFile(saved.path);
      throw e;
    }
  }

  async function swapPhoto(path: string | null, message: string) {
    const { orphanImagePath: old, previousPath } = await outfits.setImage(id, path, nowIso());
    undo.offer({
      message,
      undo: async () => {
        const { orphanImagePath } = await outfits.setImage(id, previousPath, nowIso());
        if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
      },
      commit: async () => {
        if (old) await ImageService.deleteFile(old);
      },
    });
    reload();
  }

  const choosePhoto = (source: 'library' | 'camera') =>
    run(async () => {
      if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        cameraDenied();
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

  const removePhoto = () => void run(() => swapPhoto(null, 'Photo removed'), 'Could not remove the photo');

  const archive = () =>
    confirmDestructive(
      'Archive outfit',
      `Archive “${outfit.name}”? It leaves the outfit list; its wear history, plans and photo are kept.`,
      'Archive',
      () =>
        void run(async () => {
          await outfits.archive(id, nowIso());
          allowLeave();
          router.back();
        }, 'Could not archive'),
    );

  const restore = () => void change(() => outfits.unarchive(id, nowIso()));

  /** Text only: the system share sheet sends a summary of the outfit, never the photo. */
  const shareOutfit = async () => {
    try {
      await Share.share({ message: outfitShareText(outfit, outfit.garments) }, { dialogTitle: 'Share outfit' });
    } catch (e) {
      Alert.alert('Could not share', errorText(e));
    }
  };

  const deleteForever = () =>
    confirmDestructive('Delete permanently', `Delete “${outfit.name}” for good? Plans for it are removed; wear history is kept.`, 'Delete', () =>
      void run(async () => {
        const restoreOutfit = await snapshotOutfit(db, id);
        const { orphanImagePath } = await outfits.removeWithImage(id);
        undo.offer({
          message: `Deleted ${outfit.name}`,
          undo: restoreOutfit,
          commit: async () => {
            if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
          },
        });
        allowLeave();
        router.back();
      }, 'Could not delete'),
    );

  return (
    <Screen scroll>
      {form ? (
        <Card style={{ gap: spacing.lg, paddingVertical: spacing.lg }}>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Name</AppText>
            <TextField label="Outfit name" value={form.name} onChangeText={(name) => setForm({ ...form, name })} placeholder="Outfit name" autoFocus />
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Occasion</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {OCCASIONS.map((o) => (
                <Chip key={o} label={o} selected={form.occasion === o} onPress={() => setForm({ ...form, occasion: form.occasion === o ? '' : o })} />
              ))}
            </View>
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Notes</AppText>
            <TextField label="Notes" value={form.notes} onChangeText={(notes) => setForm({ ...form, notes })} placeholder="Optional" multiline />
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button title="Save" onPress={saveDetails} loading={busy} style={{ flex: 1 }} />
            <Button
              title="Cancel"
              variant="secondary"
              style={{ flex: 1 }}
              onPress={() => cancelEdit(
                !!stored && !!form && (form.name !== stored.name || form.notes !== (stored.notes ?? '') || form.occasion !== (stored.occasion ?? '')),
                () => setForm(null),
              )}
            />
          </View>
        </Card>
      ) : (
        <View style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
            <View style={{ flex: 1, gap: spacing.xs }}>
              <AppText variant="title" header>{outfit.name}</AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm }}>
                {outfit.archived_at ? <Badge label="Archived" tone="neutral" /> : null}
                {outfit.occasion ? <Badge label={outfit.occasion} tone="neutral" /> : null}
                <AppText variant="caption" color={t.muted} style={numeric}>
                  {lastWorn ? `Last worn ${formatDay(lastWorn)}` : 'Not worn yet'}
                </AppText>
              </View>
              {outfit.notes ? <AppText variant="body" color={t.muted}>{outfit.notes}</AppText> : null}
            </View>
            <Button title="Edit" variant="secondary" onPress={() => setForm({ name: outfit.name, notes: outfit.notes ?? '', occasion: outfit.occasion ?? '' })} />
          </View>
          <Rule />
        </View>
      )}

      {!form && outfit.image_path ? (
        <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.lg, overflow: 'hidden' }}>
          <GarmentThumb
            uri={outfit.image_path}
            full
            fit="contain"
            iconSize={48}
            label={`Photo of ${outfit.name}`}
            style={{ aspectRatio: 4 / 5, borderRadius: 0 }}
          />
        </View>
      ) : null}

      {outfit.garments.length > 0 ? (
        <OutfitComposition garments={outfit.garments} />
      ) : null}

      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          title="Plan today"
          variant="secondary"
          disabled={busy}
          onPress={planToday}
          style={{ flex: 1 }}
        />
        {wornNow ? (
          <Pop from={0.85} style={{ flex: 1 }}>
            {/* Still a button: pressing it again also sends the clothes to laundry again. */}
            <Button title="✓ Worn today" accessibilityLabel="Worn today, recorded" disabled={busy} onPress={wornToday} />
          </Pop>
        ) : (
          <Button title="Worn today" variant="secondary" disabled={busy} onPress={wornToday} style={{ flex: 1 }} />
        )}
      </View>

      <Card padded={false}>
        {outfit.garments.length > 0 ? (
          <>
            <ActionRow icon="cube-outline" title="View in 3D" onPress={() => router.push(`/studio?outfit=${id}` as Href)} />
            <ActionRow
              icon="image-outline"
              title="Share picture"
              subtitle="The clothes’ photos on one card"
              disabled={busy}
              onPress={() => void run(() => picture.share(outfit.garments), 'Could not share the picture')}
            />
          </>
        ) : null}
        <ActionRow icon="share-social-outline" title="Share outfit" subtitle="As a text list" disabled={busy} onPress={() => void shareOutfit()} last />
      </Card>
      {picture.canvas}

      <View style={{ gap: spacing.sm }}>
        <SectionHeader
          title={`${outfit.garments.length} garment${outfit.garments.length === 1 ? '' : 's'}`}
          action={<Button title="+ Add" accessibilityLabel="Add garments to this outfit" variant="secondary" onPress={() => setPicking(true)} />}
        />
        <Rule />
      </View>
      {outfit.garments.length < 2 ? (
        <AppText variant="caption" color={t.warn}>This outfit has fewer than two garments. Add more to complete it.</AppText>
      ) : null}
      <OutfitItems
        garments={outfit.garments}
        onReorder={(next) => void change(() => outfits.reorder(id, next, nowIso()))}
        onRemove={remove}
        onOpen={(gid) => router.push(`/garment/${gid}`)}
      />
      <GarmentPicker visible={picking} garments={all} selected={ids} onToggle={toggle} onClose={() => setPicking(false)} />

      <View style={{ gap: spacing.md }}>
        <SectionHeader title="Collections" />
        <Rule />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {data.groups.map((g) => {
            const member = data.memberOf.includes(g.id);
            return <Chip key={g.id} label={g.name} selected={member} onPress={() => void change(() => collections.setMember(g.id, id, !member))} />;
          })}
        </View>
        <TextField label="New collection name" value={newCollection} onChangeText={setNewCollection} placeholder="New collection, e.g. Travel" />
        {newCollection.trim() ? (
          <Button
            title="Create and add"
            variant="secondary"
            disabled={busy}
            onPress={() => void change(async () => {
              await collections.setMember(await collections.create(newId(), newCollection, nowIso()), id, true);
              setNewCollection('');
            })}
          />
        ) : null}
      </View>

      {data.lists.length > 0 ? (
        <View style={{ gap: spacing.md }}>
          <SectionHeader title="Pack this outfit" />
          <Rule />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {data.lists.map((l) => (
              <Chip
                key={l.id}
                label={l.name}
                selected={false}
                onPress={() => void change(async () => {
                  const added = await packing.add(l.id, ids, nowIso());
                  Alert.alert(l.name, added ? `Added ${added} to the list.` : 'Everything here is already on the list.');
                })}
              />
            ))}
          </View>
        </View>
      ) : null}

      <Card padded={false}>
        <ActionRow icon="images-outline" title={outfit.image_path ? 'Change photo' : 'Add a photo'} disabled={busy} onPress={() => void choosePhoto('library')} />
        <ActionRow icon="camera-outline" title="Take a photo" disabled={busy} onPress={() => void choosePhoto('camera')} />
        {outfit.image_path ? <ActionRow icon="close-circle-outline" title="Remove photo" disabled={busy} onPress={removePhoto} /> : null}
        <ActionRow
          icon="copy-outline"
          title="Duplicate outfit"
          disabled={busy}
          onPress={() => void run(async () => {
            const copy = newId();
            await outfits.duplicate(id, copy, nowIso());
            router.replace(`/outfit/${copy}`);
          }, 'Could not duplicate')}
        />
        {outfit.archived_at ? (
          <>
            <ActionRow icon="arrow-undo-outline" title="Restore to outfits" disabled={busy} onPress={restore} />
            <ActionRow icon="trash-outline" title="Delete permanently" tone="danger" disabled={busy} onPress={deleteForever} last />
          </>
        ) : (
          <ActionRow icon="archive-outline" title="Archive outfit" subtitle="Its history is kept" disabled={busy} onPress={archive} last />
        )}
      </Card>
    </Screen>
  );
}
