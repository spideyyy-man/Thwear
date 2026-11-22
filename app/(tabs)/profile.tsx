import React, { useCallback, useState } from 'react';
import { Switch, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Screen, ScreenHeader, SectionHeader } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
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
  const { db, prefs, garments, ingestion, outfits } = useDb();
  const [confirmImports, setConfirmImports] = useState(true);
  const [storage, setStorage] = useState({ importedBytes: 0, ownedBytes: 0, garments: 0, imported: 0, outfits: 0 });
  const [schemaVersion, setSchemaVersion] = useState(0);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      // Storage is summed from the DB (O(1)) rather than stat-ing every file: imported originals are
      // owned by ingestion records, manually-added originals by their garment. Together they cover
      // every original on disk, each counted once.
      const [pref, importedBytes, ownedBytes, g, i, o, ver] = await Promise.all([
        prefs.get('confirm_imports'),
        ingestion.totalOriginalBytes(),
        garments.totalOwnedImageBytes(),
        garments.count(),
        ingestion.count(),
        outfits.count(),
        db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'),
      ]);
      if (!active) return;
      setConfirmImports(pref == null ? true : pref === 'true');
      setStorage({ importedBytes, ownedBytes, garments: g, imported: i, outfits: o });
      setSchemaVersion(ver?.user_version ?? 0);
    })();
    return () => {
      active = false;
    };
  }, [db, prefs, garments, ingestion, outfits]);

  useFocusEffect(load);

  const version = (Constants.expoConfig?.version as string | undefined) ?? '1.0.0';
  const totalBytes = storage.importedBytes + storage.ownedBytes;
  const importedPct = totalBytes ? (storage.importedBytes / totalBytes) * 100 : 0;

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
        <AppText variant="display" style={{ marginTop: spacing.sm }}>{formatBytes(totalBytes)}</AppText>
        <AppText variant="caption" color={t.muted}>Original photos stored on this device</AppText>

        {/* Storage usage bar: imported originals vs. manually-added garment photos. */}
        <View style={{ height: 10, borderRadius: radius.pill, backgroundColor: t.bgElevated, overflow: 'hidden', marginTop: spacing.md, flexDirection: 'row' }}>
          {totalBytes > 0 ? (
            <>
              <View style={{ width: `${importedPct}%`, backgroundColor: t.accent }} />
              <View style={{ width: `${100 - importedPct}%`, backgroundColor: t.success }} />
            </>
          ) : null}
        </View>
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <LegendRow color={t.accent} label="Imported photos" value={`${formatBytes(storage.importedBytes)} · ${storage.imported}`} />
          <LegendRow color={t.success} label="Garment photos" value={formatBytes(storage.ownedBytes)} />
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
        <SectionHeader title="Database health" />
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Row label="Engine" value="SQLite (local-first)" />
          <Row label="Schema version" value={`v${schemaVersion}`} />
          <Row label="Integrity" value="Foreign keys enforced" />
          <Row label="Imported records" value={String(storage.imported)} />
        </View>
        <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.sm }}>
          Everything is stored on this device. Related writes are transactional and migrations are forward-only.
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

function LegendRow({ color, label, value }: { color: string; label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
        <AppText variant="body" color={t.muted}>{label}</AppText>
      </View>
      <AppText variant="label">{value}</AppText>
    </View>
  );
}
