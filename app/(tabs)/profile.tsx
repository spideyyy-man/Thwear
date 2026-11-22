import React, { useCallback, useState } from 'react';
import { Switch, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Screen, ScreenHeader, SectionHeader } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';
import { getDetectionProvider } from '../../src/detection';
import { ALL_CLASSES, GARMENT_CLASSES, MACRO_CATEGORIES, SPECIAL_OUTCOMES, prettyName } from '../../src/taxonomy/taxonomy';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProfileScreen() {
  const t = useTheme();
  const router = useRouter();
  const { prefs, garments, ingestion, outfits } = useDb();
  const [confirmImports, setConfirmImports] = useState(true);
  const [storage, setStorage] = useState<{ bytes: number; garments: number; imported: number; outfits: number }>({
    bytes: 0,
    garments: 0,
    imported: 0,
    outfits: 0,
  });

  const load = useCallback(() => {
    let active = true;
    (async () => {
      // Storage is summed from the DB (O(1)) rather than stat-ing every file: imported originals are
      // owned by ingestion records, manually-added originals by their garment. Together they cover
      // every original on disk, each counted once.
      const [pref, importedBytes, ownedBytes, g, i, o] = await Promise.all([
        prefs.get('confirm_imports'),
        ingestion.totalOriginalBytes(),
        garments.totalOwnedImageBytes(),
        garments.count(),
        ingestion.count(),
        outfits.count(),
      ]);
      if (!active) return;
      setConfirmImports(pref == null ? true : pref === 'true');
      setStorage({ bytes: importedBytes + ownedBytes, garments: g, imported: i, outfits: o });
    })();
    return () => {
      active = false;
    };
  }, [prefs, garments, ingestion, outfits]);

  useFocusEffect(load);

  const version = (Constants.expoConfig?.version as string | undefined) ?? '1.0.0';

  return (
    <Screen scroll>
      <ScreenHeader title="Profile" />

      <Card>
        <SectionHeader title="Preferences" />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md }}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <AppText variant="body">Confirm before bulk import</AppText>
            <AppText variant="caption" color={t.muted}>Ask for confirmation before saving selected photos.</AppText>
          </View>
          <Switch
            value={confirmImports}
            onValueChange={(v) => {
              setConfirmImports(v);
              void prefs.set('confirm_imports', String(v));
            }}
            trackColor={{ true: t.accent, false: t.border }}
          />
        </View>
      </Card>

      <Card>
        <SectionHeader title="Storage" />
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Row label="Original photos" value={formatBytes(storage.bytes)} />
          <Row label="Imported photos" value={String(storage.imported)} />
          <Row label="Garments" value={String(storage.garments)} />
          <Row label="Outfits" value={String(storage.outfits)} />
        </View>
      </Card>

      <Card>
        <SectionHeader title="Detection" />
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Row label="Active provider" value={getDetectionProvider().id} />
          <Row label="Status" value="MODEL_UNAVAILABLE → NOT FOUND" />
        </View>
        <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.sm }}>
          The garment detection/segmentation model is not integrated yet. Imported photos honestly show NOT FOUND.
        </AppText>
      </Card>

      <Card>
        <SectionHeader title="Taxonomy" />
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Row label="Macro categories" value={String(MACRO_CATEGORIES.length)} />
          <Row label="Canonical classes" value={String(GARMENT_CLASSES.length)} />
          <Row label="Special outcomes" value={String(SPECIAL_OUTCOMES.length)} />
          <Row label="Total entries" value={String(ALL_CLASSES.length)} />
        </View>
        <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.sm }}>
          {SPECIAL_OUTCOMES.map((c) => prettyName(c.name)).join(' · ')} are detection outcomes, not canonical
          garment classes.
        </AppText>
        <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.xs }}>
          Source of truth: research/phase3-taxonomy-spec/canonical_categories.json
        </AppText>
      </Card>

      <Button title="View ingestion history" variant="secondary" onPress={() => router.push('/ingest/history')} />
      <AppText variant="caption" color={t.muted} style={{ textAlign: 'center' }}>Wardrobe OS v{version} · local-first</AppText>
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <AppText variant="body" color={t.muted}>{label}</AppText>
      <AppText variant="label">{value}</AppText>
    </View>
  );
}
