import React, { useCallback, useState } from 'react';
import { Alert, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useDb } from '../../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Card, LoadingView, Screen } from '../../../src/components/ui';
import { radius, spacing, useTheme } from '../../../src/theme';
import { ImageService } from '../../../src/services/images';
import { uiLabelForStatus } from '../../../src/detection';
import type { DetectionStatus } from '../../../src/detection/types';
import type { IngestionRecord } from '../../../src/features/ingestion/types';

/**
 * Full-screen preview of a single imported photo: the image, when/where it came from, its detection
 * status, and the actions the library supports — classify & add to the closet, re-run detection, or
 * delete. Linked garments make the photo load-bearing, so deletion is refused with a clear message.
 */
export default function ImportedPhotoScreen() {
  const t = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ingestion, ingestionService } = useDb();
  const [rec, setRec] = useState<IngestionRecord | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const row = id ? await ingestion.getById(id) : null;
      if (!active) return;
      setRec(row);
      setLoaded(true);
    })();
    return () => {
      active = false;
    };
  }, [id, ingestion]);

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

  const status = rec.detection_status as DetectionStatus;

  async function reDetect() {
    setBusy(true);
    try {
      await ingestionService.redetect(rec!.id);
      load();
      Alert.alert('Detection re-run', 'Detection isn’t trained yet, so this photo still shows NOT FOUND. You can add it to your closet by hand.');
    } catch (e) {
      Alert.alert('Could not re-run detection', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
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
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="sparkles-outline" size={16} color={t.muted} />
            <AppText variant="body" color={t.muted}>Detection</AppText>
          </View>
          <Badge label={uiLabelForStatus(status)} tone={status === 'MODEL_UNAVAILABLE' ? 'warn' : 'neutral'} />
        </View>
      </Card>

      <Button
        title="Classify & add to closet"
        onPress={() => router.push({ pathname: '/garment/new', params: { ingestionId: rec.id, imagePath: rec.original_path } })}
      />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Button title="Re-run detection" variant="secondary" onPress={reDetect} loading={busy} style={{ flex: 1 }} />
        <Button title="Delete" variant="danger" onPress={confirmDelete} disabled={busy} style={{ flex: 1 }} />
      </View>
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
