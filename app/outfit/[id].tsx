import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import {
  AppText,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  LoadingView,
  Screen,
  SectionHeader,
  TextField,
} from '../../src/components/ui';
import { OutfitComposition } from '../../src/components/OutfitComposition';
import { radius, spacing, useTheme } from '../../src/theme';
import { nowIso } from '../../src/services/ids';
import { OCCASIONS } from '../../src/features/outfits/validation';
import { classById, prettyName } from '../../src/taxonomy/taxonomy';
import type { Garment } from '../../src/features/garments/types';
import type { OutfitWithGarments } from '../../src/features/outfits/types';
import { garmentLabel } from '../../src/features/garments/display';

export default function OutfitDetailScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { outfits, garments } = useDb();
  const [outfit, setOutfit] = useState<OutfitWithGarments | null>(null);
  const [allGarments, setAllGarments] = useState<Garment[]>([]);
  const [loaded, setLoaded] = useState(false);

  // Inline editing of name/notes/occasion.
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [occasion, setOccasion] = useState('');

  // Collapsible "add garments" picker.
  const [picking, setPicking] = useState(false);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const [row, all] = await Promise.all([
        id ? outfits.getWithGarments(id) : Promise.resolve(null),
        garments.list(),
      ]);
      if (active) {
        setOutfit(row);
        setAllGarments(all);
        setLoaded(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [id, outfits, garments]);

  useFocusEffect(load);

  // Garments in the closet that aren't already part of this outfit.
  const candidates = useMemo(() => {
    if (!outfit) return [];
    const inOutfit = new Set(outfit.garments.map((g) => g.id));
    return allGarments.filter((g) => !inOutfit.has(g.id));
  }, [allGarments, outfit]);

  if (!loaded) return <LoadingView />;
  if (!outfit) {
    return (
      <Screen>
        <AppText variant="heading">Outfit not found</AppText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  function startEditing() {
    setName(outfit!.name);
    setNotes(outfit!.notes ?? '');
    setOccasion(outfit!.occasion ?? '');
    setEditing(true);
  }

  async function saveDetails() {
    const trimmed = name.trim();
    if (!trimmed) {
      Alert.alert('Name required', 'Give the outfit a name.');
      return;
    }
    await outfits.updateMeta(outfit!.id, trimmed, notes.trim() || null, occasion.trim() || null, nowIso());
    setEditing(false);
    load();
  }

  async function addGarment(gid: string) {
    await outfits.addGarment(outfit!.id, gid, nowIso());
    load();
  }

  function removeGarment(gid: string) {
    Alert.alert('Remove garment', 'Remove this garment from the outfit?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await outfits.removeGarment(outfit!.id, gid, nowIso());
          load();
        },
      },
    ]);
  }

  function deleteOutfit() {
    Alert.alert('Delete outfit', `Delete “${outfit!.name}”?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await outfits.remove(outfit!.id);
          router.back();
        },
      },
    ]);
  }

  return (
    <Screen scroll>
      {editing ? (
        <Card style={{ gap: spacing.sm }}>
          <AppText variant="label" color={t.muted}>Name</AppText>
          <TextField value={name} onChangeText={setName} placeholder="Outfit name" autoFocus />
          <AppText variant="label" color={t.muted} style={{ marginTop: spacing.xs }}>Occasion</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {OCCASIONS.map((o) => (
              <Chip key={o} label={o} selected={occasion === o} onPress={() => setOccasion((prev) => (prev === o ? '' : o))} />
            ))}
          </View>
          <AppText variant="label" color={t.muted} style={{ marginTop: spacing.xs }}>Notes</AppText>
          <TextField value={notes} onChangeText={setNotes} placeholder="Optional" multiline />
          <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.xs }}>
            <Button title="Save" onPress={saveDetails} style={{ flex: 1 }} />
            <Button title="Cancel" variant="secondary" onPress={() => setEditing(false)} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
            <View style={{ flex: 1, gap: spacing.xs }}>
              <AppText variant="title">{outfit.name}</AppText>
              {outfit.occasion ? <Badge label={outfit.occasion} tone="neutral" /> : null}
              {outfit.notes ? <AppText variant="body" color={t.muted}>{outfit.notes}</AppText> : null}
            </View>
            <Button title="Edit" variant="secondary" onPress={startEditing} />
          </View>
          {outfit.garments.length > 0 ? (
            <Card>
              <OutfitComposition garments={outfit.garments} />
            </Card>
          ) : null}
        </>
      )}

      <SectionHeader
        title={`${outfit.garments.length} garment${outfit.garments.length === 1 ? '' : 's'}`}
        action={
          candidates.length > 0 ? (
            <Button
              title={picking ? 'Done' : '+ Add'}
              variant={picking ? 'secondary' : 'primary'}
              onPress={() => setPicking((p) => !p)}
            />
          ) : undefined
        }
      />

      {picking ? (
        candidates.length === 0 ? (
          <AppText variant="body" color={t.muted}>Every garment is already in this outfit.</AppText>
        ) : (
          <Card style={{ gap: spacing.sm }}>
            <AppText variant="label" color={t.muted}>Tap a garment to add it</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
              {candidates.map((g) => (
                <Pressable key={g.id} onPress={() => addGarment(g.id)} style={{ width: '31%' }}>
                  <View
                    style={{
                      aspectRatio: 1,
                      borderRadius: radius.md,
                      overflow: 'hidden',
                      borderWidth: 1,
                      borderColor: t.border,
                      backgroundColor: t.bgElevated,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {g.image_path ? (
                      <Image source={{ uri: g.image_path }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                    ) : (
                      <Ionicons name="shirt-outline" size={24} color={t.muted} />
                    )}
                    <View
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        backgroundColor: t.accent,
                        borderRadius: radius.pill,
                        padding: 2,
                      }}
                    >
                      <Ionicons name="add" size={14} color={t.onAccent} />
                    </View>
                  </View>
                  <AppText variant="caption" numberOfLines={1} style={{ marginTop: 4 }}>{garmentLabel(g)}</AppText>
                </Pressable>
              ))}
            </View>
          </Card>
        )
      ) : null}

      {outfit.garments.length === 0 ? (
        <EmptyState
          icon="shirt-outline"
          title="No garments yet"
          message={
            candidates.length > 0
              ? 'Add garments from your closet to build this outfit.'
              : 'Add garments to your closet first, then add them here.'
          }
        />
      ) : (
        outfit.garments.map((g) => (
          <Card key={g.id} style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
            <View style={{ width: 52, height: 52, borderRadius: 10, overflow: 'hidden', backgroundColor: t.bgElevated }}>
              {g.image_path ? (
                <Image source={{ uri: g.image_path }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
              ) : null}
            </View>
            <Pressable style={{ flex: 1 }} onPress={() => router.push(`/garment/${g.id}`)}>
              <AppText variant="body">{garmentLabel(g)}</AppText>
              <AppText variant="caption" color={t.muted}>
                {g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised'}
              </AppText>
            </Pressable>
            <Button title="Remove" variant="ghost" onPress={() => removeGarment(g.id)} />
          </Card>
        ))
      )}

      <Button title="Delete outfit" variant="danger" onPress={deleteOutfit} />
    </Screen>
  );
}
