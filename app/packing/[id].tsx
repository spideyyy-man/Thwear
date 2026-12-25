import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Share, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { serialQueue } from '../../src/db/serialize';
import { useDb } from '../../src/providers/DatabaseProvider';
import {
  ActionRow,
  AppText,
  Button,
  Card,
  EmptyState,
  LoadingView,
  Rule,
  Screen,
  ScreenHeader,
  SectionHeader,
} from '../../src/components/ui';
import { GarmentPicker } from '../../src/components/GarmentPicker';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { Grow, Pop } from '../../src/components/motion';
import { PackingForm, packingFormFrom, type PackingFormState } from '../../src/components/PackingForm';
import { useUndo } from '../../src/components/Undo';
import { LoadError, cancelEdit, confirmDestructive, errorText, useAction, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { packedLabel, packingDates, tripDays, packingShareText } from '../../src/features/packing/display';
import type { PackingItem } from '../../src/features/packing/repository';
import { validatePackingList } from '../../src/features/packing/validation';
import { snapshotPackingList } from '../../src/features/undo/snapshot';
import { garmentLabel } from '../../src/features/garments/display';
import { allLooks } from '../../src/features/suggest/engine';
import { loadBlockedPairs } from '../../src/features/suggest/repository';
import { OUTFIT_NAME_MAX } from '../../src/features/outfits/validation';
import { classById, prettyName } from '../../src/taxonomy/taxonomy';
import { newId, nowIso } from '../../src/services/ids';

/** Looks shown before asking for more, and added by each "Show more". */
const LOOKS_STEP = 4;

/** What the clothes on the list can make together. Laundry is ignored: the trip is later. */
function PackedLooks({ items, blocked, busy, onSave }: { items: PackingItem[]; blocked: ReadonlySet<string>; busy: boolean; onSave: (ids: string[]) => void }) {
  const t = useTheme();
  const [showing, setShowing] = useState(LOOKS_STEP);
  const { count, looks, unused, advice } = useMemo(
    () => allLooks(items.map((i) => ({ ...i, id: i.garment_id, name: i.name ?? '' })), blocked),
    [items, blocked],
  );
  return (
    <View style={{ gap: spacing.md, paddingTop: spacing.md }}>
      <SectionHeader title="What can I wear?" />
      <AppText variant="body" color={t.muted}>
        {advice ?? `These clothes make ${count === 1 ? 'one look' : `${count} looks`}.`}
      </AppText>
      {count > 0 && unused.length > 0 ? (
        <AppText variant="caption" color={t.muted}>In none of them: {unused.map(garmentLabel).join(', ')}.</AppText>
      ) : null}
      {looks.slice(0, showing).map(({ key, pieces }) => {
        const names = pieces.map(garmentLabel).join(' · ');
        return (
          <Card key={key} style={{ gap: spacing.sm }}>
            <OutfitComposition garments={pieces} />
            <AppText variant="label">{names}</AppText>
            {pieces.length > 1 ? (
              <Button title="Save look" accessibilityLabel={`Save look: ${names}`} variant="secondary" disabled={busy} onPress={() => onSave(pieces.map((p) => p.id))} />
            ) : null}
          </Card>
        );
      })}
      {looks.length > showing ? (
        <Button title="Show more looks" variant="ghost" onPress={() => setShowing((n) => n + LOOKS_STEP)} />
      ) : null}
    </View>
  );
}

/** One line of a packing list: tick it, look at it, or take it off the list. */
function PackingRow({
  name,
  subtitle,
  uri,
  packed,
  onToggle,
  onRemove,
  onOpen,
}: {
  name: string;
  subtitle: string | null;
  uri: string | null;
  packed: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onOpen: () => void;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: packed }}
        accessibilityLabel={`Mark ${name} as ${packed ? 'not packed' : 'packed'}`}
        // A 48dp target around a 26dp box.
        style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginHorizontal: -spacing.sm }}
      >
        <View
          style={{
            width: 26,
            height: 26,
            borderRadius: radius.sm,
            borderWidth: 1.5,
            borderColor: packed ? t.accent : t.controlBorder,
            backgroundColor: packed ? t.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {packed ? <Pop from={0.6}><Ionicons name="checkmark" size={16} color={t.onAccent} /></Pop> : null}
        </View>
      </Pressable>

      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Open ${name}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}
      >
        <GarmentThumb uri={uri} fit="contain" style={{ width: 40 }} iconSize={16} />
        <View style={{ flex: 1, gap: spacing.xxs }}>
          <AppText variant="body" numberOfLines={1} color={packed ? t.muted : t.text} style={packed ? { textDecorationLine: 'line-through' } : undefined}>
            {name}
          </AppText>
          {subtitle ? (
            <AppText variant="caption" color={t.muted} numberOfLines={1}>{subtitle}</AppText>
          ) : null}
        </View>
      </Pressable>

      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Take ${name} off the list`} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.md }}>
        <Ionicons name="close" size={18} color={t.muted} />
      </Pressable>
    </View>
  );
}

export default function PackingListScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { db, packing, garments, outfits } = useDb();
  const undo = useUndo();
  const [form, setForm] = useState<PackingFormState | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, run } = useAction();
  const [ticks] = useState(serialQueue);

  const fetcher = useCallback(async () => {
    const [entry, all, blocked] = await Promise.all([packing.get(id), garments.list(-1), loadBlockedPairs(db)]);
    return { entry, all, blocked };
  }, [id, db, packing, garments]);
  const { data, error, reload } = useLoad(fetcher);

  const entry = data?.entry ?? null;
  const loading = !data && !error;

  // The guard needs a stable answer before data arrives; a form can only exist once it has.
  const original = entry ? packingFormFrom(entry.list) : null;
  const dirty = form != null && original != null && JSON.stringify(form) !== JSON.stringify(original);
  const allowLeave = useUnsavedGuard(dirty);

  const onList = useMemo(() => new Set(entry?.items.map((i) => i.garment_id) ?? []), [entry]);
  const candidates = useMemo(() => (data?.all ?? []).filter((g) => !onList.has(g.id)), [data?.all, onList]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (loading) return <LoadingView />;
  if (!entry) {
    return (
      <Screen>
        <EmptyState
          icon="briefcase-outline"
          title="This list is gone"
          message="It was deleted, or it belongs to a backup that has not been restored."
          action={<Button title="Back to packing" variant="secondary" onPress={() => router.replace('/packing')} />}
        />
      </Screen>
    );
  }

  const { list, items } = entry;
  const dates = packingDates(list.start_date, list.end_date);
  const days = tripDays(list.start_date, list.end_date);
  const packedCount = items.filter((i) => i.packed).length;
  const pct = items.length === 0 ? 0 : Math.round((packedCount / items.length) * 100);

  const startEdit = () => {
    setErrors([]);
    setForm(packingFormFrom(list));
  };

  const saveEdit = () => {
    if (!form) return;
    const check = validatePackingList(form);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors([]);
    void run(async () => {
      await packing.update(id, form);
      allowLeave();
      setForm(null);
      reload();
    }, 'Could not save the list');
  };

  const openPicker = () => {
    setPicked([]);
    setPicking(true);
  };

  const addPicked = () => {
    if (picked.length === 0) return;
    void run(async () => {
      await packing.add(id, picked, nowIso());
      setPicking(false);
      setPicked([]);
      reload();
    }, 'Could not add the clothes');
  };

  const saveLook = (ids: string[]) =>
    void run(async () => {
      const outfitId = newId();
      const ts = nowIso();
      await outfits.create({ id: outfitId, name: `${Array.from(list.name).slice(0, OUTFIT_NAME_MAX - 5).join('')} look`, created_at: ts, updated_at: ts }, ids);
      router.push(`/outfit/${outfitId}`);
    }, 'Could not save the look');

  // Queued rather than ignored while busy, so ticking several items quickly loses none.
  const setPacked = (garmentId: string, packed: boolean) =>
    void ticks(() => packing.setPacked(id, garmentId, packed)).then(reload, (e) => Alert.alert('Could not update the tick', errorText(e)));

  // In the same queue as the ticks, so Undo knows about the ones tapped just before.
  const setAll = (packed: boolean) =>
    void ticks(async () => {
      const changed = ((await packing.get(id))?.items ?? []).filter((i) => i.packed !== packed).map((i) => i.garment_id);
      await packing.setAllPacked(id, packed);
      undo.offer({
        message: packed ? 'Ticked everything' : 'Cleared the ticks',
        undo: () =>
          ticks(async () => {
            for (const garmentId of changed) await packing.setPacked(id, garmentId, !packed);
          }),
      });
    }).then(reload, (e) => Alert.alert('Could not update the list', errorText(e)));

  const removeItem = (garmentId: string, name: string) =>
    confirmDestructive('Take off the list', `Remove ${name} from ${list.name}? It stays in your closet.`, 'Remove', () =>
      void run(async () => {
        await packing.removeItem(id, garmentId);
        reload();
      }, 'Could not remove it'),
    );

  const duplicate = () =>
    void run(async () => {
      const copy = newId();
      await packing.duplicate(id, copy, nowIso());
      router.replace(`/packing/${copy}`);
    }, 'Could not duplicate the list');

  const shareList = () =>
    void run(async () => {
      const lines = items.map((i) => ({
        label: [i.name?.trim() || prettyName(classById(i.class_id ?? -1)?.name ?? '') || 'Garment', i.color].filter(Boolean).join(', '),
        packed: !!i.packed,
      }));
      await Share.share({ message: packingShareText(list.name, dates, lines) }, { dialogTitle: 'Share packing list' });
    }, 'Could not share the list');

  const removeList = () =>
    confirmDestructive('Delete list', `Delete ${list.name}? The clothes stay in your closet.`, 'Delete', () =>
      void run(async () => {
        const restore = await snapshotPackingList(db, id);
        await packing.remove(id);
        undo.offer({ message: `Deleted ${list.name}`, undo: restore });
        allowLeave();
        router.back();
      }, 'Could not delete the list'),
    );

  return (
    <Screen scroll>
      <View style={{ gap: spacing.lg }}>
        {form ? (
          <>
            <ScreenHeader rule title="Edit list" subtitle="Name, dates and note" />
            <PackingForm value={form} onChange={setForm} errors={errors} />
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title="Save" onPress={saveEdit} loading={busy} style={{ flex: 1 }} />
              <Button
                title="Cancel"
                variant="secondary"
                style={{ flex: 1 }}
                onPress={() => cancelEdit(dirty, () => {
                  setForm(null);
                  setErrors([]);
                })}
              />
            </View>
          </>
        ) : (
          <>
            <ScreenHeader
              rule
              title={list.name}
              subtitle={[dates, days ? `${days} ${days === 1 ? 'day' : 'days'}` : null].filter(Boolean).join(' · ') || 'No dates set'}
              action={<Button title="Edit" variant="ghost" onPress={startEdit} />}
            />

            {list.note ? <AppText variant="lede" color={t.muted}>{list.note}</AppText> : null}

            <View style={{ gap: spacing.sm }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md }}>
                <AppText variant="label">{packedLabel(packedCount, items.length)}</AppText>
                {items.length > 0 ? (
                  <Button
                    title={packedCount === items.length ? 'Clear ticks' : 'Tick all'}
                    variant="ghost"
                    onPress={() => setAll(packedCount !== items.length)}
                  />
                ) : null}
              </View>
              <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }} style={{ height: 6, borderRadius: radius.pill, backgroundColor: t.border, overflow: 'hidden' }}>
                <Grow to={pct / 100} color={t.accent} />
              </View>
            </View>

            {items.length === 0 ? (
              <EmptyState
                icon="shirt-outline"
                title="No clothes on this list"
                message="Add what you plan to take, then tick each piece off as it goes into the bag."
                action={<Button title="Add clothes" onPress={openPicker} />}
              />
            ) : (
              <>
                <Card padded={false} style={{ paddingHorizontal: spacing.lg }}>
                  {items.map((item, i) => {
                    const name = item.name?.trim() || prettyName(classById(item.class_id ?? -1)?.name ?? '') || 'Garment';
                    const cls = prettyName(classById(item.class_id ?? -1)?.name ?? '');
                    const subtitle = [item.color, cls, item.in_laundry ? 'In the wash' : item.available ? null : 'Unavailable']
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <React.Fragment key={item.garment_id}>
                        {i > 0 ? <Rule /> : null}
                        <PackingRow
                          name={name}
                          subtitle={subtitle || null}
                          uri={item.image_path}
                          packed={item.packed}
                          onToggle={() => setPacked(item.garment_id, !item.packed)}
                          onRemove={() => removeItem(item.garment_id, name)}
                          onOpen={() => router.push(`/garment/${item.garment_id}`)}
                        />
                      </React.Fragment>
                    );
                  })}
                </Card>
                <Button title="Add clothes" variant="secondary" onPress={openPicker} />
                <PackedLooks items={items} blocked={data!.blocked} busy={busy} onSave={saveLook} />
              </>
            )}

            <View style={{ gap: spacing.sm, paddingTop: spacing.md }}>
              <SectionHeader title="List" />
              <Card padded={false}>
                <ActionRow icon="share-outline" title="Share list" onPress={shareList} disabled={busy} />
                <ActionRow icon="copy-outline" title="Duplicate list" subtitle="The same clothes, nothing ticked" onPress={duplicate} disabled={busy} />
                <ActionRow icon="trash-outline" title="Delete this list" tone="danger" onPress={removeList} disabled={busy} last />
              </Card>
            </View>
          </>
        )}

        <GarmentPicker
          visible={picking}
          garments={candidates}
          selected={picked}
          onToggle={(gid) => setPicked((prev) => (prev.includes(gid) ? prev.filter((x) => x !== gid) : [...prev, gid]))}
          // Closing never drops what was picked without asking: only the button below adds it.
          onClose={() => cancelEdit(picked.length > 0, () => setPicking(false))}
          title="Add to the list"
          countLabel={(n) => `${n} to add`}
          footer={
            picked.length > 0 ? (
              <Button
                title={`Add ${picked.length === 1 ? 'one' : picked.length} to the list`}
                onPress={addPicked}
                loading={busy}
              />
            ) : (
              <AppText variant="caption" color={t.muted}>Tap the clothes you want to take.</AppText>
            )
          }
        />
      </View>
    </Screen>
  );
}
