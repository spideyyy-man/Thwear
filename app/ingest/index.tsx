import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { useUnsavedGuard } from '../../src/components/screen-helpers';
import { Grow } from '../../src/components/motion';
import { AppText, Button, Card, Rule, SectionHeader } from '../../src/components/ui';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import type { ImportItem, ImportSummary } from '../../src/features/ingestion/service';
import type { IngestionSource } from '../../src/features/ingestion/types';
import { drainCapturedPhotos } from '../../src/features/ingestion/cameraBuffer';
import { dropShots } from '../../src/features/ingestion/pendingShots';
import { recoverPhotos } from '../../src/services/recovered-photos';

interface Picked {
  uri: string;
  width: number | null;
  height: number | null;
  source: IngestionSource;
}

export default function IngestScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, ingestionService, prefs } = useDb();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  // Per-photo failure reasons from the last import, keyed by uri. Drives the retry UI; only failed
  // photos remain in `picked` after an import, so these are the photos the user can retry.
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Photos taken or picked just before Android closed the app.
  const [recovered, setRecovered] = useState(0);
  const hasFailures = Object.keys(errors).length > 0;
  // Chosen but not yet imported photos would be lost by leaving.
  useUnsavedGuard(picked.length > 0);

  const forget = useCallback(
    (uris: string[]) => {
      dropShots(db, uris).catch((e) => console.warn('Could not update the list of unfinished photos', e));
    },
    [db],
  );
  const unfinished = useRef(picked);
  unfinished.current = picked;
  useEffect(
    () => () => {
      // Left by choice, after "Discard changes?". Android closing the app must not count as that.
      if (AppState.currentState === 'active') forget(unfinished.current.map((p) => p.uri));
    },
    [forget],
  );

  const takeCaptured = useCallback(() => {
    const captured = drainCapturedPhotos();
    if (captured.length === 0) return;
    setPicked((prev) => {
      const seen = new Set(prev.map((p) => p.uri));
      return [...prev, ...captured.filter((c) => !seen.has(c.uri))];
    });
    setSummary(null);
  }, []);

  // Photos from the camera screen are waiting when we return here; one saved from a closed app may follow.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      takeCaptured();
      void recoverPhotos(db).then((count) => {
        // If the screen has gone, the photos stay queued for the next visit.
        if (!active || count === 0) return;
        takeCaptured();
        setRecovered(count);
      });
      return () => {
        active = false;
      };
    }, [db, takeCaptured]),
  );

  function addFromCamera() {
    router.push('/ingest/camera');
  }

  async function addFromGallery() {
    // The system photo picker needs no storage permission.
    try {
      const res = await ImagePicker.launchImageLibraryAsync({
        allowsMultipleSelection: true,
        selectionLimit: 0,
        quality: 0.8,
        mediaTypes: ['images'],
      });
      appendAssets(res, 'gallery');
    } catch (e) {
      Alert.alert('Could not open your photos', e instanceof Error ? e.message : String(e));
    }
  }

  function appendAssets(res: ImagePicker.ImagePickerResult, source: IngestionSource) {
    if (res.canceled) return;
    const next: Picked[] = res.assets.map((a) => ({
      uri: a.uri,
      width: a.width ?? null,
      height: a.height ?? null,
      source,
    }));
    // de-dupe by uri within the current selection
    setPicked((prev) => {
      const seen = new Set(prev.map((p) => p.uri));
      return [...prev, ...next.filter((n) => !seen.has(n.uri))];
    });
    setSummary(null);
  }

  function removeAt(uri: string) {
    setPicked((prev) => prev.filter((p) => p.uri !== uri));
    forget([uri]);
    setErrors((prev) => {
      if (!(uri in prev)) return prev;
      const next = { ...prev };
      delete next[uri];
      return next;
    });
  }

  const importing = useRef(false);

  async function runImport() {
    if (picked.length === 0 || importing.current) return;
    importing.current = true;
    setBusy(true);
    setProgress({ done: 0, total: picked.length });
    try {
      const items: ImportItem[] = picked.map((p) => ({ uri: p.uri, source: p.source, width: p.width, height: p.height }));
      const result = await ingestionService.importBatch(items, (done, total) => setProgress({ done, total }));
      setSummary(result);
      setRecovered(0);
      const counts = [
        `${result.imported} imported`,
        result.duplicates > 0 && `${result.duplicates} already here`,
        result.failed > 0 && `${result.failed} failed`,
      ];
      AccessibilityInfo.announceForAccessibility?.(`Import complete. ${counts.filter(Boolean).join(', ')}.`);
      // Keep the photos that failed, as a retry queue, and any that arrived while this batch ran.
      // Imported and duplicate-skipped photos are removed.
      const nextErrors: Record<string, string> = {};
      for (const r of result.results) {
        if (r.outcome === 'failed') nextErrors[r.uri] = r.error ?? 'Unknown error';
      }
      setErrors(nextErrors);
      const tried = new Set(items.map((i) => i.uri));
      forget([...tried].filter((uri) => nextErrors[uri] === undefined));
      setPicked((prev) => prev.filter((p) => nextErrors[p.uri] !== undefined || !tried.has(p.uri)));
    } catch (e) {
      // A throw here means the whole batch could not run (not a per-photo failure); keep the
      // selection intact so nothing is lost and the user can try again.
      Alert.alert('Import failed', e instanceof Error ? e.message : String(e));
    } finally {
      importing.current = false;
      setBusy(false);
    }
  }

  /**
   * Honours the saved `confirm_imports` preference, read fresh from the database so a change made in
   * Profile (even across an app restart) is always respected: true (default) asks first; false imports
   * immediately.
   */
  async function startImport() {
    if (picked.length === 0) return;
    const pref = await prefs.get('confirm_imports');
    const confirm = pref == null ? true : pref === 'true';
    if (!confirm) {
      void runImport();
      return;
    }
    Alert.alert('Import photos', `Save ${picked.length} photo${picked.length === 1 ? '' : 's'} to your wardrobe?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Import', onPress: () => void runImport() },
    ]);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['bottom']}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl }}>
        <View style={{ gap: spacing.md }}>
          <AppText variant="lede" color={t.muted}>
            Capture or select multiple photos, review them, then import. Next, open each photo to add its garments to
            your closet.
          </AppText>
          <Rule />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button title="Camera" variant="secondary" onPress={addFromCamera} disabled={busy} style={{ flex: 1 }} />
            <Button title="Gallery" variant="secondary" onPress={addFromGallery} disabled={busy} style={{ flex: 1 }} />
          </View>
        </View>

        {summary ? (
          <Card padded={false}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.lg }}>
              <Ionicons
                name={summary.failed > 0 ? 'alert-circle' : 'checkmark-circle'}
                size={20}
                color={summary.failed > 0 ? t.danger : t.success}
              />
              <AppText variant="heading" header style={{ flex: 1 }}>
                {summary.failed > 0 ? 'Import finished with issues' : 'Import complete'}
              </AppText>
            </View>
            <Rule />
            <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.xs }}>
              <ResultRow label="Imported" value={summary.imported} />
              {summary.duplicates > 0 ? (
                <>
                  <Rule />
                  <ResultRow label="Duplicates skipped" value={summary.duplicates} />
                </>
              ) : null}
              {summary.failed > 0 ? (
                <>
                  <Rule />
                  <ResultRow label="Failed" value={summary.failed} />
                </>
              ) : null}
            </View>
            <Rule />
            <View style={{ padding: spacing.lg, gap: spacing.md }}>
              <AppText variant="caption" color={t.muted}>Open a photo to add its garments to your closet.</AppText>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button title="Add garments" onPress={() => router.replace('/ingest/queue')} style={{ flex: 1 }} />
                <Button title="Done" variant="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
              </View>
            </View>
          </Card>
        ) : null}

        {picked.length > 0 ? (
          <>
            <View style={{ gap: spacing.sm }}>
              <SectionHeader
                title={hasFailures && !busy ? 'Needs attention' : 'Selected'}
                action={
                  <AppText variant="label" color={t.muted} style={numeric}>
                    {picked.length}
                  </AppText>
                }
              />
              <Rule />
              {hasFailures && !busy ? (
                <AppText variant="caption" color={t.danger}>
                  Review the reasons below, remove any you want to skip, then retry.
                </AppText>
              ) : (
                <AppText variant="caption" color={t.muted}>
                  {busy ? 'Importing — keep this screen open.' : 'Tap × on a photo to remove it.'}
                </AppText>
              )}
              {recovered > 0 && !busy ? (
                <View accessibilityLiveRegion="polite">
                  <AppText variant="caption" color={t.muted}>
                    The app closed before it could save {recovered === 1 ? 'a photo' : `${recovered} photos`}. Import to keep{' '}
                    {recovered === 1 ? 'it' : 'them'}.
                  </AppText>
                </View>
              ) : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {picked.map((p, index) => {
                const err = errors[p.uri];
                return (
                  <View key={p.uri} style={{ width: '31%', gap: spacing.xs }}>
                    <View
                      style={{
                        width: '100%',
                        aspectRatio: 1,
                        borderRadius: radius.md,
                        overflow: 'hidden',
                        borderWidth: 1,
                        borderColor: err ? t.danger : t.border,
                        backgroundColor: t.bgElevated,
                      }}
                    >
                      <Image source={{ uri: p.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 4,
                          left: 4,
                          backgroundColor: t.scrim,
                          borderRadius: radius.pill,
                          width: 22,
                          height: 22,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name={p.source === 'camera' ? 'camera' : 'images'} size={12} color="#fff" />
                      </View>
                      {!busy ? (
                        <Pressable
                          onPress={() => removeAt(p.uri)}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove photo ${index + 1} of ${picked.length}`}
                          style={{ position: 'absolute', top: 0, right: 0, width: 48, height: 48, alignItems: 'flex-end', padding: 4 }}
                        >
                          <View style={{ backgroundColor: t.scrim, borderRadius: radius.pill, width: 26, height: 26, alignItems: 'center', justifyContent: 'center' }}>
                            <Ionicons name="close" size={16} color="#fff" />
                          </View>
                        </Pressable>
                      ) : null}
                    </View>
                    {err ? (
                      <AppText variant="caption" color={t.danger} numberOfLines={2}>
                        {err}
                      </AppText>
                    ) : null}
                  </View>
                );
              })}
            </View>

            {busy ? (
              <Card padded={false}>
                <View
                  accessible
                  accessibilityRole="progressbar"
                  accessibilityLabel="Importing photos"
                  accessibilityValue={{ min: 0, max: progress.total, now: progress.done, text: `${progress.done} of ${progress.total}` }}
                  style={{ padding: spacing.lg, gap: spacing.sm }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md }}>
                    <AppText variant="body" style={numeric} numberOfLines={1}>
                      Importing {progress.done} of {progress.total}
                    </AppText>
                    <AppText variant="label" color={t.muted} style={numeric}>
                      {progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%
                    </AppText>
                  </View>
                  <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: t.border, overflow: 'hidden' }}>
                    <Grow to={progress.total ? progress.done / progress.total : 0} color={t.accent} />
                  </View>
                </View>
              </Card>
            ) : (
              <Button
                title={`${hasFailures ? 'Retry' : 'Import'} ${picked.length} photo${picked.length === 1 ? '' : 's'}`}
                onPress={() => void startImport()}
              />
            )}
          </>
        ) : summary ? null : (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <Ionicons name="images-outline" size={26} color={t.faint} />
            <AppText variant="body" color={t.muted}>No photos selected yet.</AppText>
            <AppText variant="caption" color={t.muted} style={{ textAlign: 'center', maxWidth: 280 }}>
              Choose Camera or Gallery above. Photos stay on this device.
            </AppText>
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ResultRow({ label, value }: { label: string; value: number }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md, paddingVertical: spacing.md }}>
      <AppText variant="body" color={t.muted}>{label}</AppText>
      <AppText variant="label" style={numeric}>{String(value)}</AppText>
    </View>
  );
}
