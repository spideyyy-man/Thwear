import React, { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, EmptyState, Screen, TextField } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import { validateOutfit } from '../../src/features/outfits/validation';
import { newId, nowIso } from '../../src/services/ids';
import type { Garment } from '../../src/features/garments/types';

export default function NewOutfitScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, outfits } = useDb();
  const [all, setAll] = useState<Garment[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');

  const load = useCallback(() => {
    let active = true;
    garments.list().then((rows) => active && setAll(rows));
    return () => {
      active = false;
    };
  }, [garments]);

  useFocusEffect(load);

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
    const id = newId();
    const ts = nowIso();
    await outfits.create({ id, name: name.trim(), notes: notes.trim() || null, created_at: ts, updated_at: ts }, ids);
    router.replace(`/outfit/${id}`);
  }

  if (all.length === 0) {
    return (
      <Screen>
        <EmptyState
          title="No garments to combine"
          message="Add at least two garments to your closet before building an outfit."
          action={<Button title="Go to closet" onPress={() => router.replace('/closet')} />}
        />
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <AppText variant="label" color={t.muted}>Name</AppText>
      <TextField value={name} onChangeText={setName} placeholder="e.g. Weekend casual" autoFocus />
      <AppText variant="label" color={t.muted}>Notes</AppText>
      <TextField value={notes} onChangeText={setNotes} placeholder="Optional" multiline />

      <AppText variant="label" color={t.muted}>Select garments ({selected.size} chosen · need ≥ 2)</AppText>
      <ScrollView horizontal={false} contentContainerStyle={{ paddingBottom: spacing.lg }}>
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
                    <AppText variant="caption" color={t.muted}>No image</AppText>
                  )}
                  {on ? (
                    <View style={{ position: 'absolute', top: 4, right: 4, backgroundColor: t.accent, borderRadius: radius.pill, padding: 2 }}>
                      <Ionicons name="checkmark" size={14} color={t.onAccent} />
                    </View>
                  ) : null}
                </View>
                <AppText variant="caption" numberOfLines={1} style={{ marginTop: 4 }}>{g.name}</AppText>
              </Pressable>
            );
          })}
        </View>
      </ScrollView>

      <Button title="Save outfit" onPress={save} />
    </Screen>
  );
}
