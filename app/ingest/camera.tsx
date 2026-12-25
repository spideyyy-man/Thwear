import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppState, BackHandler, Linking, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import { pushCapturedPhotos, type CapturedPhoto } from '../../src/features/ingestion/cameraBuffer';
import { dropShots, keepShots } from '../../src/features/ingestion/pendingShots';
import { useDb } from '../../src/providers/DatabaseProvider';

/**
 * Full-screen integrated camera. Live preview -> capture -> review (retake / use)
 * -> accepted shots collect in a session tray -> Done hands the whole session to
 * the ingest review grid via the camera buffer. No detection runs here.
 */
export default function CameraScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db } = useDb();
  const [permission, requestPermission, checkPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [facing, setFacing] = useState<CameraType>('back');
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<CapturedPhoto | null>(null);
  const [session, setSession] = useState<CapturedPhoto[]>([]);

  // The camera may have been allowed in Settings while we were away.
  const granted = permission?.granted;
  useEffect(() => {
    if (granted) return;
    const sub = AppState.addEventListener('change', (state) => state === 'active' && void checkPermission());
    return () => sub.remove();
  }, [granted, checkPermission]);

  // Android hardware back: dismiss a review shot first, otherwise run the same guarded cancel as the
  // close button (confirming before discarding unsaved captures) instead of silently popping the screen.
  useEffect(() => {
    const onBack = () => {
      if (review) {
        setReview(null);
        return true;
      }
      cancel();
      return true;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review, session]);

  // --- Permission states -------------------------------------------------
  if (!permission) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <AppText variant="body" color="#fff">Preparing camera…</AppText>
        </View>
      </SafeAreaView>
    );
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.lg }}>
          <Ionicons name="camera-outline" size={48} color={t.muted} />
          <AppText variant="heading" header style={{ textAlign: 'center' }}>Camera access needed</AppText>
          <AppText variant="body" color={t.muted} style={{ textAlign: 'center' }}>
            thwear uses the camera to capture garment photos. Nothing leaves your device.
          </AppText>
          {permission.canAskAgain ? (
            <Button title="Grant camera access" onPress={() => void requestPermission()} />
          ) : (
            <Button title="Open settings" onPress={() => void Linking.openSettings()} />
          )}
          <Button title="Back" variant="ghost" onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    );
  }

  // --- Actions -----------------------------------------------------------
  async function capture() {
    if (busy) return;
    setBusy(true);
    try {
      const photo = await cameraRef.current?.takePictureAsync({ quality: 0.8 });
      if (photo?.uri) {
        setReview({
          uri: photo.uri,
          width: photo.width ?? null,
          height: photo.height ?? null,
          source: 'camera',
        });
      }
    } catch (e) {
      Alert.alert('Capture failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function useShot() {
    if (!review) return;
    setSession((prev) => [...prev, review]);
    // Offered again on the next start if Android closes the app before the import.
    keepShots(db, [review]).catch((e) => console.warn('Could not note the photo', e));
    setReview(null);
  }

  function retake() {
    setReview(null);
  }

  function done() {
    pushCapturedPhotos(session);
    router.back();
  }

  function cancel() {
    if (session.length === 0) {
      router.back();
      return;
    }
    Alert.alert('Discard captures?', `You have ${session.length} photo${session.length === 1 ? '' : 's'} not yet added.`, [
      { text: 'Keep capturing', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          dropShots(db, session.map((p) => p.uri)).catch((e) => console.warn('Could not forget the photos', e));
          router.back();
        },
      },
    ]);
  }

  // --- Review of the just-captured shot ----------------------------------
  if (review) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
        <Image source={{ uri: review.uri }} style={{ flex: 1 }} contentFit="contain" />
        <View style={{ flexDirection: 'row', gap: spacing.md, padding: spacing.lg }}>
          <Button title="Retake" variant="secondary" onPress={retake} style={{ flex: 1 }} />
          <Button title="Use photo" onPress={useShot} style={{ flex: 1 }} />
        </View>
      </SafeAreaView>
    );
  }

  // --- Live camera -------------------------------------------------------
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar style="light" />
      <CameraView ref={cameraRef} style={{ flex: 1 }} facing={facing} />

      {/* Top bar */}
      <SafeAreaView style={{ position: 'absolute', top: 0, left: 0, right: 0 }} edges={['top']}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: spacing.lg }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Close camera" onPress={cancel} hitSlop={10} style={pill(t.scrim)}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Switch camera" onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} hitSlop={10} style={pill(t.scrim)}>
            <Ionicons name="camera-reverse-outline" size={22} color="#fff" />
          </Pressable>
        </View>
      </SafeAreaView>

      {/* Bottom controls */}
      <SafeAreaView style={{ position: 'absolute', bottom: 0, left: 0, right: 0 }} edges={['bottom']}>
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          {session.length === 0 ? (
            // On its own dark pill so it can be read over a light floor or wall.
            <View style={{ alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
              <AppText variant="caption" color="#fff">Lay it flat or hang it against a plain background</AppText>
            </View>
          ) : null}
          {session.length > 0 ? (
            <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
              {session.slice(-5).map((p) => (
                <Image key={p.uri} source={{ uri: p.uri }} style={{ width: 44, height: 44, borderRadius: radius.sm }} contentFit="cover" />
              ))}
              <AppText variant="caption" color="#fff">{session.length} captured</AppText>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ width: 96 }} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Take photo"
              onPress={capture}
              disabled={busy}
              hitSlop={12}
              style={{
                width: 72,
                height: 72,
                borderRadius: 36,
                backgroundColor: busy ? 'rgba(255,255,255,0.4)' : '#fff',
                borderWidth: 4,
                borderColor: 'rgba(255,255,255,0.5)',
              }}
            />
            <View style={{ width: 96, alignItems: 'flex-end' }}>
              <Button
                title={session.length > 0 ? `Done (${session.length})` : 'Done'}
                variant={session.length > 0 ? 'primary' : 'secondary'}
                onPress={done}
              />
            </View>
          </View>
        </View>
      </SafeAreaView>
    </View>
  );
}

/** Dark circular control over the live preview; the scrim keeps it legible on any background. */
const pill = (scrim: string) => ({
  backgroundColor: scrim,
  borderRadius: 999,
  width: 48,
  height: 48,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
});
