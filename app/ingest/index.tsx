import React, { useCallback, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../../src/providers/DatabaseProvider';
import { useUnsavedGuard } from '../../src/components/screen-helpers';
import { AppText, Button, Card } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import type { ImportItem, ImportSummary } from '../../src/features/ingestion/service';
import type { IngestionSource } from '../../src/features/ingestion/types';
import { drainCapturedPhotos } from '../../src/features/ingestion/cameraBuffer';

interface Picked {
  uri: string;
  width: number | null;
  height: number | null;
  source: IngestionSource;
}

export default function IngestScreen() {
  const t = useTheme();
  const router = useRouter();
  const { ingestionService, prefs } = useDb();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  // Per-photo failure reasons from the last import, keyed by uri. Drives the retry UI; only failed
  // photos remain in `picked` after an import, so these are the photos the user can retry.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const hasFailures = Object.keys(errors).length > 0;
  // Chosen but not yet imported photos would be lost by leaving.
  useUnsavedGuard(picked.length > 0);

  // Drain any photos captured in the full-screen camera screen when we return here.
  useFocusEffect(
    useCallback(() => {
      const captured = drainCapturedPhotos();
      if (captured.length === 0) return;
      setPicked((prev) => {
        const seen = new Set(prev.map((p) => p.uri));
        const next = captured
          .filter((c) => !seen.has(c.uri))
          .map((c) => ({ uri: c.uri, width: c.width, height: c.height, source: c.source }));
        return [...prev, ...next];
      });
      setSummary(null);
    }, []),
  );

  function addFromCamera() {
    router.push('/ingest/camera');
  }

  async function addFromGallery() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return denied('gallery');
    const res = await ImagePicker.launchImageLibraryAsync({
      allowsMultipleSelection: true,
      selectionLimit: 0,
      quality: 0.8,
      mediaTypes: ['images'],
    });
    appendAssets(res, 'gallery');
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

  function denied(kind: string) {
    Alert.alert(
      'Permission needed',
      `Wardrobe OS needs ${kind} access to add photos. Enable it in Settings.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Open settings', onPress: () => void Linking.openSettings() },
      ],
    );
  }

  function removeAt(uri: string) {
    setPicked((prev) => prev.filter((p) => p.uri !== uri));
    setErrors((prev) => {
      if (!(uri in prev)) return prev;
      const next = { ...prev };
      delete next[uri];
      return next;
    });
  }

  async function runImport() {
    if (picked.length === 0) return;
    setBusy(true);
    setProgress({ done: 0, total: picked.length });
    try {
      const items: ImportItem[] = picked.map((p) => ({ uri: p.uri, source: p.source, width: p.width, height: p.height }));
      const result = await ingestionService.importBatch(items, (done, total) => setProgress({ done, total }));
      setSummary(result);
      // Keep ONLY the photos that failed, so the selection becomes a retry queue. Imported and
      // duplicate-skipped photos are removed; their failure reasons (if any) drive the per-tile UI.
      const nextErrors: Record<string, string> = {};
      for (const r of result.results) {
        if (r.outcome === 'failed') nextErrors[r.uri] = r.error ?? 'Unknown error';
      }
      setErrors(nextErrors);
      setPicked((prev) => prev.filter((p) => nextErrors[p.uri] !== undefined));
    } catch (e) {
      // A throw here means the whole batch could not run (not a per-photo failure); keep the
      // selection intact so nothing is lost and the user can try again.
      Alert.alert('Import failed', e instanceof Error ? e.message : String(e));
    } finally {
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
        <AppText variant="body" color={t.muted}>
          Capture or select multiple photos, review them, then import. Next, open each photo to add its garments to
          your closet.
        </AppText>

        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Button title="Camera" variant="secondary" onPress={addFromCamera} style={{ flex: 1 }} />
          <Button title="Gallery" variant="secondary" onPress={addFromGallery} style={{ flex: 1 }} />
        </View>

        {summary ? (
          <Card style={{ gap: spacing.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Ionicons
                name={summary.failed > 0 ? 'alert-circle' : 'checkmark-circle'}
                size={22}
                color={summary.failed > 0 ? t.danger : t.success}
              />
              <AppText variant="heading">{summary.failed > 0 ? 'Import finished with issues' : 'Import complete'}</AppText>
            </View>
            <View style={{ gap: spacing.sm }}>
              <ResultRow icon="checkmark-circle-outline" color={t.success} label="Imported" value={summary.imported} />
              {summary.duplicates > 0 ? (
                <ResultRow icon="copy-outline" color={t.warn} label="Duplicates skipped" value={summary.duplicates} />
              ) : null}
              {summary.failed > 0 ? (
                <ResultRow icon="alert-circle-outline" color={t.danger} label="Failed" value={summary.failed} />
              ) : null}
            </View>
            <AppText variant="caption" color={t.muted}>Open a photo to add its garments to your closet.</AppText>
            <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.xs }}>
              <Button title="Add garments" onPress={() => router.replace('/ingest/history')} style={{ flex: 1 }} />
              <Button title="Done" variant="secondary" onPress={() => router.back()} style={{ flex: 1 }} />
            </View>
          </Card>
        ) : null}

        {picked.length > 0 ? (
          <>
            {hasFailures && !busy ? (
              <AppText variant="label" color={t.danger}>
                {picked.length} photo{picked.length === 1 ? '' : 's'} failed — review the reasons below, remove any you
                want to skip, then retry.
              </AppText>
            ) : (
              <AppText variant="label" color={t.muted}>
                {picked.length} photo{picked.length === 1 ? '' : 's'} ready{busy ? '' : ' — tap × to remove'}
              </AppText>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {picked.map((p) => {
                const err = errors[p.uri];
                return (
                  <View key={p.uri} style={{ width: '31%' }}>
                    <View style={{ width: '100%', aspectRatio: 1 }}>
                      <Image
                        source={{ uri: p.uri }}
                        style={{
                          width: '100%',
                          height: '100%',
                          borderRadius: radius.md,
                          borderWidth: err ? 2 : 1,
                          borderColor: err ? t.danger : t.border,
                        }}
                        contentFit="cover"
                      />
                      <View
                        style={{
                          position: 'absolute',
                          bottom: 4,
                          left: 4,
                          backgroundColor: 'rgba(0,0,0,0.6)',
                          borderRadius: radius.pill,
                          paddingHorizontal: 6,
                          height: 20,
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 3,
                        }}
                      >
                        <Ionicons
                          name={err ? 'alert-circle' : p.source === 'camera' ? 'camera' : 'images'}
                          size={11}
                          color={err ? t.danger : '#fff'}
                        />
                      </View>
                      {!busy ? (
                        <Pressable
                          onPress={() => removeAt(p.uri)}
                          accessibilityRole="button"
                          accessibilityLabel="Remove photo"
                          hitSlop={14}
                          style={{
                            position: 'absolute',
                            top: 4,
                            right: 4,
                            backgroundColor: 'rgba(0,0,0,0.6)',
                            borderRadius: radius.pill,
                            width: 24,
                            height: 24,
                            alignItems: 'center',
                            justifyContent: 'center',
                          }}
                        >
                          <Ionicons name="close" size={16} color="#fff" />
                        </Pressable>
                      ) : null}
                    </View>
                    {err ? (
                      <AppText variant="caption" color={t.danger} numberOfLines={2} style={{ marginTop: 4 }}>
                        {err}
                      </AppText>
                    ) : null}
                  </View>
                );
              })}
            </View>

            {busy ? (
              <Card>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <AppText variant="label">Importing {progress.done}/{progress.total}…</AppText>
                  <AppText variant="label" color={t.muted}>
                    {progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%
                  </AppText>
                </View>
                <View style={{ height: 6, borderRadius: 3, backgroundColor: t.border, marginTop: spacing.sm, overflow: 'hidden' }}>
                  <View
                    style={{
                      height: 6,
                      backgroundColor: t.accent,
                      width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                    }}
                  />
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
            <Ionicons name="images-outline" size={28} color={t.muted} />
            <AppText variant="body" color={t.muted}>No photos selected yet.</AppText>
          </Card>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ResultRow({
  icon,
  color,
  label,
  value,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  color: string;
  label: string;
  value: number;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name={icon} size={18} color={color} />
        <AppText variant="body" color={t.muted}>{label}</AppText>
      </View>
      <AppText variant="label">{String(value)}</AppText>
    </View>
  );
}
