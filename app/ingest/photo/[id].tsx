import React, { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../../src/providers/DatabaseProvider';
import { AppText, Button, LoadingView, Rule, Screen, SectionHeader } from '../../../src/components/ui';
import { numeric, radius, spacing, useTheme } from '../../../src/theme';
import { ImageService } from '../../../src/services/images';
import { garmentLabel } from '../../../src/features/garments/display';
import type { Garment } from '../../../src/features/garments/types';
import type { IngestionRecord } from '../../../src/features/ingestion/types';

/**
 * Full-screen preview of a single imported photo: the image, when/where it came from, the garments
 * made from it, and the actions — add a garment or delete. Linked garments make the photo
 * load-bearing, so deletion is refused with a clear message.
 */
export default function ImportedPhotoScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ingestion, garments } = useDb();
  const [linked, setLinked] = useState<Garment[]>([]);
  const [rec, setRec] = useState<IngestionRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const row = id ? await ingestion.getById(id) : null;
      const made = row ? await garments.listByIngestion(row.id) : [];
      if (!active) return;
      setLinked(made);
      setRec(row);
      setLoaded(true);
    })();
    return () => {
      active = false;
    };
  }, [id, ingestion, garments]);

  useFocusEffect(load);

  if (!loaded) return <LoadingView />;
  if (!rec) {
    return (
      <Screen>
        <AppText variant="title" header>Photo not found</AppText>
        <AppText variant="body" color={t.muted}>It may have been deleted.</AppText>
        <Button title="Back" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  function confirmDelete() {
    Alert.alert('Delete imported photo', 'This permanently removes the photo from your import history and deletes its file.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            const { orphanImagePath, blockedByGarment } = await ingestion.deleteImport(rec!.id);
            if (blockedByGarment) {
              Alert.alert(
                'Photo is in use',
                'A garment in your closet was created from this photo. Delete that garment first, then you can remove the photo.',
              );
              return;
            }
            if (orphanImagePath) await ImageService.deleteFile(orphanImagePath);
            router.back();
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : String(e));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <Screen scroll>
      <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: t.bgElevated }}>
        <Image source={{ uri: rec.original_path }} style={{ width: '100%', height: 380 }} contentFit="contain" />
      </View>

      <View>
        <DetailRow label="Source" value={rec.source === 'camera' ? 'Camera' : 'Gallery'} />
        <Rule />
        <DetailRow label="Imported" value={new Date(rec.created_at).toLocaleString()} />
        {rec.width && rec.height ? (
          <>
            <Rule />
            <DetailRow label="Dimensions" value={`${rec.width} × ${rec.height}`} />
          </>
        ) : null}
      </View>

      {linked.length > 0 ? (
        <View style={{ gap: spacing.sm }}>
          <SectionHeader title="In your closet from this photo" />
          <Rule />
          {linked.map((g) => (
            <View key={g.id}>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/garment/${g.id}`)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, minHeight: 44 }}
              >
                <AppText variant="body" style={{ flex: 1 }}>{garmentLabel(g)}</AppText>
                <Ionicons name="chevron-forward" size={16} color={t.faint} />
              </Pressable>
              <Rule />
            </View>
          ))}
        </View>
      ) : null}

      <View style={{ gap: spacing.sm }}>
        <Button
          title={linked.length > 0 ? 'Add another garment' : 'Add garment from this photo'}
          onPress={() => router.push({ pathname: '/garment/new', params: { ingestionId: rec.id } })}
        />
        <Button title="Delete photo" variant="danger" onPress={confirmDelete} loading={busy} />
      </View>
    </Screen>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.lg, paddingVertical: spacing.md }}>
      <AppText variant="caption" color={t.muted} style={{ width: 84 }}>{label}</AppText>
      <AppText variant="body" style={[numeric, { flex: 1 }]}>{value}</AppText>
    </View>
  );
}
