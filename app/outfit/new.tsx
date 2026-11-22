import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, EmptyState, Screen, SectionHeader, TextField } from '../../src/components/ui';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { radius, spacing, useTheme } from '../../src/theme';
import { OCCASIONS, validateOutfit } from '../../src/features/outfits/validation';
import { newId, nowIso } from '../../src/services/ids';
import type { Garment } from '../../src/features/garments/types';
import { garmentLabel } from '../../src/features/garments/display';

export default function NewOutfitScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, outfits } = useDb();
  const [all, setAll] = useState<Garment[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    let active = true;
    garments.list().then((rows) => active && setAll(rows));
    return () => {
      active = false;
    };
  }, [garments]);

  useFocusEffect(load);

  const selectedGarments = useMemo(() => all.filter((g) => selected.has(g.id)), [all, selected]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    const ids = [...selected];
    const result = validateOutfit({ name, garmentIds: ids });
    if (!result.ok) {
      Alert.alert('Check your outfit', result.errors.join('\n'));
      return;
    }
    setSaving(true);
    try {
      const id = newId();
      const ts = nowIso();
      await outfits.create(
        { id, name: name.trim(), notes: notes.trim() || null, occasion: occasion.trim() || null, created_at: ts, updated_at: ts },
        ids,
      );
      router.replace(`/outfit/${id}`);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  if (all.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon="shirt-outline"
          title="No garments to combine"
          message="Add at least two garments to your closet before building an outfit."
          action={<Button title="Go to closet" onPress={() => router.replace('/closet')} />}
        />
      </Screen>
    );
  }

  const enough = selected.size >= 2;

  return (
    <Screen scroll>
      {/* Live visual composition of what's selected. */}
      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText variant="heading">Your outfit</AppText>
          <AppText variant="label" color={enough ? t.success : t.muted}>
            {selected.size} selected{enough ? '' : ' · need ≥ 2'}
          </AppText>
        </View>
        {selectedGarments.length > 0 ? (
          <OutfitComposition garments={selectedGarments} />
        ) : (
          <AppText variant="body" color={t.muted}>Tap garments below to build the look.</AppText>
        )}
      </Card>

      <View style={{ gap: spacing.sm }}>
        <AppText variant="label" color={t.muted}>Name</AppText>
        <TextField value={name} onChangeText={setName} placeholder="e.g. Weekend casual" />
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
        <TextField value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
      </View>

      <SectionHeader title="Choose garments" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
        {all.map((g) => {
          const on = selected.has(g.id);
          return (
            <Pressable key={g.id} onPress={() => toggle(g.id)} style={{ width: '31%' }}>
              <View
                style={{
                  aspectRatio: 1,
                  borderRadius: radius.md,
                  overflow: 'hidden',
                  borderWidth: 2,
                  borderColor: on ? t.accent : t.border,
                  backgroundColor: t.bgElevated,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                {g.image_path ? (
                  <Image source={{ uri: g.image_path }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                ) : (
                  <Ionicons name="shirt-outline" size={26} color={t.muted} />
                )}
                {on ? (
                  <>
                    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(108,140,255,0.18)' }} />
                    <View style={{ position: 'absolute', top: 4, right: 4, backgroundColor: t.accent, borderRadius: radius.pill, padding: 2 }}>
                      <Ionicons name="checkmark" size={14} color={t.onAccent} />
                    </View>
                  </>
                ) : null}
              </View>
              <AppText variant="caption" numberOfLines={1} style={{ marginTop: 4 }}>{garmentLabel(g)}</AppText>
            </Pressable>
          );
        })}
      </View>

      <Button title="Save outfit" onPress={save} loading={saving} />
    </Screen>
  );
}
