import React, { useCallback, useState } from 'react';
import { Alert, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, LoadingView, Screen, ScreenHeader, SectionHeader } from '../../src/components/ui';
import { LoadError, confirmDestructive, useAction, useLoad } from '../../src/components/screen-helpers';
import { APPEARANCES, applyAppearance, spacing, useTheme } from '../../src/theme';
import { addFromBackup, exportBackup, openBackup, pickBackup, replaceWithBackup } from '../../src/features/backup/device';
import { backupStatus } from '../../src/features/backup/reminder';
import { PasswordModal } from '../../src/components/PasswordModal';
import { useUndo } from '../../src/components/Undo';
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
    const [lastBackup, appearance, pref, imported, owned, g, i, o, schema] = await Promise.all([
      prefs.get('last_backup_at'),
      prefs.get('appearance'),
      prefs.get('confirm_imports'),
      ingestion.totalOriginalBytes(),
      garments.totalOwnedImageBytes(),
      garments.count(),
      ingestion.count(),
      outfits.count(),
      db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'),
    ]);
    return { lastBackup, appearance: appearance ?? 'system', confirmImports: pref !== 'false', imported, owned, garments: g, photos: i, outfits: o, schema: schema?.user_version ?? 0 };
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

  /** Show what is in the file and let the user choose how to bring it in. */
  const preview = (file: BackupFile, password: string) =>
    run(async () => {
      const manifest = await openBackup(file, password);
      const summary =
        `Made ${new Date(manifest.exportedAt).toLocaleString()}\n` +
        `${plural(manifest.counts.garments ?? 0, 'garment')}, ${plural(manifest.counts.outfits ?? 0, 'outfit')}, ${plural(manifest.assets.length, 'photo')}\n\n` +
        'Add keeps everything here and brings in what is missing. Replace removes what is here first.';
      Alert.alert('Restore backup', summary, [
        { text: 'Cancel', style: 'cancel' },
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
      Alert.alert('Added', `${plural(added.garments, 'garment')}, ${plural(added.outfits, 'outfit')}, ${plural(added.wears, 'wear record')}.`);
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
      <ScreenHeader title="Profile" />

      <Card style={{ gap: spacing.md }}>
        <SectionHeader title="Backup" />
        <AppText variant="caption" color={t.muted}>
          Your data exists only on this device. A backup is one file with your records and photos, saved wherever you choose.
        </AppText>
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
        onClose={() => setUnlocking(null)}
        onSubmit={(password) => {
          const file = unlocking;
          setUnlocking(null);
          if (file) void preview(file, password);
        }}
      />

      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title="Wardrobe" />
        <Button title="Insights" variant="secondary" onPress={() => router.push('/insights')} />
        <Button title="Imported photos" variant="secondary" onPress={() => router.push('/ingest/history')} />
      </Card>

      <Card>
        <SectionHeader title="Preferences" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md }}>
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
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title="Storage" />
        <Row label="Imported photos" value={`${data.photos} · ${formatBytes(data.imported)}`} />
        <Row label="Garment photos" value={formatBytes(data.owned)} />
        <Row label="Garments" value={String(data.garments)} />
        <Row label="Outfits" value={String(data.outfits)} />
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title="Privacy" />
        <AppText variant="body" color={t.muted}>
          No account, no cloud, no tracking. Photos and records stay on this device unless you export them yourself.
        </AppText>
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <SectionHeader title="About" />
        <Row label="Version" value={version} />
        <Row label="Database schema" value={`v${data.schema}`} />
      </Card>

      <Button title="Delete all data" variant="danger" onPress={wipe} disabled={busy} />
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
