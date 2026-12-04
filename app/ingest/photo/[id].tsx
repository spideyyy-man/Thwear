import React, { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../../src/providers/DatabaseProvider';
import { AppText, Button, Card, LoadingView, Screen } from '../../../src/components/ui';
import { radius, spacing, useTheme } from '../../../src/theme';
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
        <AppText variant="heading">Photo not found</AppText>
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
      <View style={{ backgroundColor: '#000', borderRadius: radius.lg, overflow: 'hidden' }}>
        <Image source={{ uri: rec.original_path }} style={{ width: '100%', height: 380 }} contentFit="contain" />
      </View>

      <Card style={{ gap: spacing.md }}>
        <Row icon={rec.source === 'camera' ? 'camera-outline' : 'images-outline'} label="Source" value={rec.source === 'camera' ? 'Camera' : 'Gallery'} />
        <Row icon="calendar-outline" label="Imported" value={new Date(rec.created_at).toLocaleString()} />
        {rec.width && rec.height ? <Row icon="resize-outline" label="Dimensions" value={`${rec.width} × ${rec.height}`} /> : null}
      </Card>

      {linked.length > 0 ? (
        <Card style={{ gap: spacing.md }}>
          <AppText variant="heading">In your closet from this photo</AppText>
          {linked.map((g) => (
            <Pressable key={g.id} accessibilityRole="button" onPress={() => router.push(`/garment/${g.id}`)}>
              <AppText variant="body" color={t.accent}>{garmentLabel(g)}</AppText>
            </Pressable>
          ))}
        </Card>
      ) : null}

      <Button
        title={linked.length > 0 ? 'Add another garment' : 'Add garment from this photo'}
        onPress={() => router.push({ pathname: '/garment/new', params: { ingestionId: rec.id } })}
      />
      <Button title="Delete photo" variant="danger" onPress={confirmDelete} loading={busy} />
    </Screen>
  );
}

function Row({ icon, label, value }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name={icon} size={16} color={t.muted} />
        <AppText variant="body" color={t.muted}>{label}</AppText>
      </View>
      <AppText variant="label">{value}</AppText>
    </View>
  );
}
