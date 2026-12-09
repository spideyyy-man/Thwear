import React, { useCallback, useState } from 'react';
import { Alert, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, EmptyState, LoadingView, Rule, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { GarmentPicker } from '../../src/components/GarmentPicker';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { OutfitItems } from '../../src/components/OutfitItems';
import { LoadError, useAction, useLoad, useUnsavedGuard } from '../../src/components/screen-helpers';
import { spacing, useTheme } from '../../src/theme';
import { OCCASIONS, validateOutfit } from '../../src/features/outfits/validation';
import { newId, nowIso } from '../../src/services/ids';
import type { Garment } from '../../src/features/garments/types';

export default function NewOutfitScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, outfits } = useDb();
  const [selected, setSelected] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState('');
  const [notes, setNotes] = useState('');
  const { busy, run } = useAction();

  const fetcher = useCallback(() => garments.list(-1), [garments]);
  const { data: all, error, reload } = useLoad(fetcher);
  const allowLeave = useUnsavedGuard(selected.length > 0 || name.trim() !== '' || notes.trim() !== '');

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!all) return <LoadingView />;
  if (all.length < 2) {
    return (
      <Screen>
        <EmptyState
          icon="shirt-outline"
          title="Not enough garments yet"
          message="Add at least two garments to your closet before building an outfit."
          action={<Button title="Add a garment" onPress={() => router.replace('/garment/new')} />}
        />
      </Screen>
    );
  }

  const byId = new Map(all.map((g) => [g.id, g]));
  const chosen = selected.map((id) => byId.get(id)).filter((g): g is Garment => !!g);
  const toggle = (id: string) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  function save() {
    const ids = chosen.map((g) => g.id);
    const result = validateOutfit({ name, garmentIds: ids });
    if (!result.ok) {
      Alert.alert('Check your outfit', result.errors.join('\n'));
      return;
    }
    void run(async () => {
      const id = newId();
      const ts = nowIso();
      await outfits.create(
        { id, name: name.trim(), notes: notes.trim() || null, occasion: occasion || null, created_at: ts, updated_at: ts },
        ids,
      );
      allowLeave();
      router.replace(`/outfit/${id}`);
    }, 'Could not save');
  }

  return (
    <Screen scroll>
      {chosen.length > 0 ? (
        <Card padded={false} style={{ padding: spacing.sm }}>
          <OutfitComposition garments={chosen} />
        </Card>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <SectionHeader
          title={`${chosen.length} garment${chosen.length === 1 ? '' : 's'}`}
          action={<Button title="Choose" variant="secondary" onPress={() => setPicking(true)} />}
        />
        <Rule />
      </View>
      {chosen.length < 2 ? <AppText variant="caption" color={t.muted}>An outfit needs at least two garments.</AppText> : null}
      <OutfitItems garments={chosen} onReorder={setSelected} onRemove={toggle} />
      <GarmentPicker visible={picking} garments={all} selected={selected} onToggle={toggle} onClose={() => setPicking(false)} />

      <View style={{ gap: spacing.md }}>
        <SectionHeader title="Details" />
        <Rule />
        <View style={{ gap: spacing.lg, marginTop: spacing.xxs }}>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Name</AppText>
            <TextField label="Outfit name" value={name} onChangeText={setName} placeholder="e.g. Weekend casual" />
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Occasion</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {OCCASIONS.map((o) => (
                <Chip key={o} label={o} selected={occasion === o} onPress={() => setOccasion((prev) => (prev === o ? '' : o))} />
              ))}
            </View>
          </View>
          <View style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Notes</AppText>
            <TextField label="Notes" value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
          </View>
        </View>
      </View>

      <Button title="Save outfit" onPress={save} loading={busy} />
    </Screen>
  );
}
