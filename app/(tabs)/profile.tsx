import React, { useCallback, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, LoadingView, Rule, Screen, ScreenHeader, SectionHeader } from '../../src/components/ui';
import { LoadError, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { APPEARANCES, applyAppearance, numeric, spacing, useTheme } from '../../src/theme';
import { addFromBackup, exportBackup, openBackup, pickBackup, replaceWithBackup } from '../../src/features/backup/device';
import { exportCsv, type ExportKind } from '../../src/features/export/device';
import { backupStatus } from '../../src/features/backup/reminder';
import { PasswordModal } from '../../src/components/PasswordModal';
import { useUndo } from '../../src/components/Undo';
import { AUTO_LAUNDRY } from '../../src/features/garments/laundry';
import { clearUserData } from '../../src/features/backup/backup';
import { ImageService } from '../../src/services/images';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

type BackupFile = NonNullable<Awaited<ReturnType<typeof pickBackup>>>['file'];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function ProfileScreen() {
  const t = useTheme();
  const router = useRouter();
  const { db, prefs, garments, ingestion, outfits } = useDb();
  const { busy, run } = useAction();
  const undo = useUndo();
  const [choosingPassword, setChoosingPassword] = useState(false);
  const [unlocking, setUnlocking] = useState<BackupFile | null>(null);
  const version = (Constants.expoConfig?.version as string | undefined) ?? '1.0.0';

  const fetcher = useCallback(async () => {
    const [lastBackup, appearance, pref, laundry, imported, owned, g, i, o, schema] = await Promise.all([
      prefs.get('last_backup_at'),
      prefs.get('appearance'),
      prefs.get('confirm_imports'),
      prefs.get(AUTO_LAUNDRY),
      ingestion.totalOriginalBytes(),
      garments.totalOwnedImageBytes(),
      garments.count(),
      ingestion.count(),
      outfits.count(),
      db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'),
    ]);
    return { lastBackup, appearance: appearance ?? 'system', confirmImports: pref !== 'false', autoLaundry: laundry === 'true', imported, owned, garments: g, photos: i, outfits: o, schema: schema?.user_version ?? 0 };
  }, [db, prefs, garments, ingestion, outfits]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const backUp = (password: string) =>
    run(async () => {
      const result = await exportBackup(db, version, new Date(), password);
      if (!result) return;
      const { manifest, name } = result;
      await prefs.set('last_backup_at', manifest.exportedAt);
      reload();
      const missing = manifest.missingAssets ? `\n${plural(manifest.missingAssets, 'photo file')} could not be found and is not included.` : '';
      Alert.alert('Backup saved', `${name}\n${plural(manifest.counts.garments ?? 0, 'garment')}, ${plural(manifest.assets.length, 'photo')}.${missing}`);
    }, 'Backup failed');

  /** The picked copy may be unencrypted: do not leave it in the cache. */
  const discard = (file: BackupFile) => {
    if (file.exists) file.delete();
  };

  /** Show what is in the file and let the user choose how to bring it in. */
  const preview = (file: BackupFile, password: string) =>
    run(async () => {
      const manifest = await openBackup(file, password);
      const summary =
        `Made ${new Date(manifest.exportedAt).toLocaleString()}\n` +
        `${plural(manifest.counts.garments ?? 0, 'garment')}, ${plural(manifest.counts.outfits ?? 0, 'outfit')}, ${plural(manifest.assets.length, 'photo')}\n\n` +
        'Add keeps everything here and brings in what is missing. Replace removes what is here first.';
      Alert.alert('Restore backup', summary, [
        { text: 'Cancel', style: 'cancel', onPress: () => discard(file) },
        { text: 'Add', onPress: () => void add(file, password) },
        {
          text: 'Replace',
          style: 'destructive',
          onPress: () =>
            confirmDestructive(
              'Replace your data?',
              `${plural(data.garments, 'garment')} and ${plural(data.outfits, 'outfit')} now in the app will be removed.`,
              'Replace',
              () => void replace(file, password),
            ),
        },
      ]);
    }, 'Can’t use that file');

  const add = (file: BackupFile, password: string) =>
    run(async () => {
      undo.flush();
      const added = await addFromBackup(db, file, password);
      reload();
      const lists = added.packingLists > 0 ? `, ${plural(added.packingLists, 'packing list')}` : '';
      Alert.alert('Added', `${plural(added.garments, 'garment')}, ${plural(added.outfits, 'outfit')}, ${plural(added.wears, 'wear record')}${lists}.`);
    }, 'Restore failed — your data was not changed');

  const replace = (file: BackupFile, password: string) =>
    run(async () => {
      // A pending undo must not put old records into the restored data.
      undo.flush();
      const manifest = await replaceWithBackup(db, file, password);
      await prefs.set('last_backup_at', manifest.exportedAt);
      applyAppearance(await prefs.get('appearance'));
      reload();
      Alert.alert('Restored', 'Your wardrobe was restored from the backup.');
    }, 'Restore failed — your data was not changed');

  const restore = () =>
    run(async () => {
      const picked = await pickBackup();
      if (!picked) return;
      if (picked.encrypted) setUnlocking(picked.file);
      // Let this action finish before starting the next one: only one runs at a time.
      else setTimeout(() => void preview(picked.file, ''), 0);
    }, 'Can’t use that file');

  const backup = backupStatus(data.lastBackup, new Date(), data.garments + data.photos > 0);

  const exportSheet = (kind: ExportKind) =>
    run(async () => {
      const saved = await exportCsv(db, kind);
      if (!saved) return;
      if (saved.rows === 0) {
        Alert.alert('Nothing to export yet', kind === 'garments' ? 'Add a garment first, then export the closet.' : 'Record what you wore on a day first, then export the log.');
        return;
      }
      const noun = kind === 'garments' ? 'garment' : 'recorded day';
      Alert.alert('Export saved', `${saved.name}\n${plural(saved.rows, noun)}.`);
    }, 'Export failed');

  const wipe = () =>
    confirmDestructive('Delete all data?', 'Every garment, photo, outfit, plan and wear record on this device. Back up first if you may want them.', 'Continue', () =>
      confirmDestructive('This cannot be undone', 'Delete everything now?', 'Delete everything', () =>
        void run(async () => {
          undo.flush();
          await db.withTransactionAsync(() => clearUserData(db));
          await ImageService.deleteAll();
          applyAppearance(null);
          reload();
        }, 'Could not delete'),
      ),
    );

  return (
    <Screen scroll>
      <ScreenHeader rule title="Profile" />

      <Card style={{ paddingVertical: spacing.lg, gap: spacing.md }}>
        <SectionHeader title="Backup" />
        <AppText variant="caption" color={t.muted}>
          Your data exists only on this device. A backup is one file with your records and photos, saved wherever you choose.
        </AppText>
        <Rule />
        <AppText variant="label" color={backup.due ? t.warn : t.text}>{backup.label}</AppText>
        <Button title="Back up now" onPress={() => setChoosingPassword(true)} loading={busy} />
        <Button title="Restore from backup" variant="secondary" onPress={() => void restore()} disabled={busy} />
      </Card>

      <PasswordModal
        visible={choosingPassword}
        choosing
        onClose={() => setChoosingPassword(false)}
        onSubmit={(password) => {
          setChoosingPassword(false);
          void backUp(password);
        }}
      />
      <PasswordModal
        visible={unlocking != null}
        choosing={false}
        onClose={() => {
          if (unlocking) discard(unlocking);
          setUnlocking(null);
        }}
        onSubmit={(password) => {
          const file = unlocking;
          setUnlocking(null);
          if (file) void preview(file, password);
        }}
      />

      <Card style={{ paddingVertical: spacing.lg, gap: spacing.md }}>
        <SectionHeader title="Export" />
        <AppText variant="caption" color={t.muted}>
          A spreadsheet you can open anywhere. Only the records are written — photos stay on this device.
        </AppText>
        <Rule />
        <Button
          title="Export garments (CSV)"
          variant="secondary"
          onPress={() => void exportSheet('garments')}
          disabled={busy}
        />
        <Button
          title="Export wear log (CSV)"
          variant="secondary"
          onPress={() => void exportSheet('wears')}
          disabled={busy}
        />
      </Card>

      <Card style={{ paddingVertical: spacing.lg, gap: spacing.md }}>
        <SectionHeader title="Wardrobe" />
        <Rule />
        <Button title="Insights" variant="secondary" onPress={() => router.push('/insights')} />
        <Button title="Imported photos" variant="secondary" onPress={() => router.push('/ingest/history')} />
      </Card>

      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="Preferences" />
        <Rule style={{ marginTop: spacing.sm }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
          {APPEARANCES.map((choice) => (
            <Chip
              key={choice}
              label={choice === 'system' ? 'System theme' : choice === 'light' ? 'Light' : 'Dark'}
              selected={data.appearance === choice}
              onPress={() => void run(async () => {
                await prefs.set('appearance', choice);
                applyAppearance(choice);
                reload();
              }, 'Could not save the preference')}
            />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md }}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <AppText variant="body">Confirm before bulk import</AppText>
            <AppText variant="caption" color={t.muted}>Ask before saving selected photos.</AppText>
          </View>
          <Switch
            accessibilityLabel="Confirm before bulk import"
            value={data.confirmImports}
            onValueChange={(v) => void run(async () => {
              await prefs.set('confirm_imports', String(v));
              reload();
            }, 'Could not save the preference')}
            trackColor={{ true: t.accent, false: t.border }}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md }}>
          <View style={{ flex: 1, paddingRight: spacing.md }}>
            <AppText variant="body">Worn clothes go to laundry</AppText>
            <AppText variant="caption" color={t.muted}>When you record today’s wear.</AppText>
          </View>
          <Switch
            accessibilityLabel="Worn clothes go to laundry"
            value={data.autoLaundry}
            onValueChange={(v) => void run(async () => {
              await prefs.set(AUTO_LAUNDRY, String(v));
              reload();
            }, 'Could not save the preference')}
            trackColor={{ true: t.accent, false: t.border }}
          />
        </View>
      </Card>

      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="Storage" />
        <Rule style={{ marginTop: spacing.sm }} />
        <Row label="Imported photos" value={`${data.photos} · ${formatBytes(data.imported)}`} />
        <Row label="Garment photos" value={formatBytes(data.owned)} />
        <Row label="Garments" value={String(data.garments)} />
        <Row label="Outfits" value={String(data.outfits)} last />
      </Card>

      <Card style={{ paddingVertical: spacing.lg, gap: spacing.md }}>
        <SectionHeader title="Privacy" />
        <Rule />
        <AppText variant="body" color={t.muted}>
          No account, no cloud, no tracking. Photos and records stay on this device unless you export them yourself.
        </AppText>
      </Card>

      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="About" />
        <Rule style={{ marginTop: spacing.sm }} />
        <Row label="Version" value={version} />
        <Row label="Database schema" value={`v${data.schema}`} last />
      </Card>

      <Button title="Delete all data" variant="danger" onPress={wipe} disabled={busy} />
    </Screen>
  );
}

function Row({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, paddingTop: spacing.sm }}>
        <AppText variant="body" color={t.muted}>{label}</AppText>
        <AppText variant="label" style={numeric} numberOfLines={1}>{value}</AppText>
      </View>
      {last ? null : <Rule />}
    </View>
  );
}
