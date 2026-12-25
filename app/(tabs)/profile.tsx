import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import { FadeIn } from '../../src/components/motion';
import { clearSample, loadSample } from '../../src/features/sample/device';
import { hasSample } from '../../src/features/sample/sample';
import { useDb } from '../../src/providers/DatabaseProvider';
import { ActionRow, AppText, Button, Card, Chip, LoadingView, Rule, Screen, ScreenHeader, SectionHeader } from '../../src/components/ui';
import { LoadError, confirmDestructive, dataChanged, errorText, useAction, useLoad } from '../../src/components/screen-helpers';
import { APPEARANCES, applyAppearance, numeric, spacing, useTheme } from '../../src/theme';
import { addFromBackup, exportBackup, openBackup, pickBackup, replaceWithBackup } from '../../src/features/backup/device';
import { exportCsv, type ExportKind } from '../../src/features/export/device';
import { backupStatus } from '../../src/features/backup/reminder';
import { PasswordModal } from '../../src/components/PasswordModal';
import { useUndo } from '../../src/components/Undo';
import { AUTO_LAUNDRY } from '../../src/features/garments/laundry';
import { finishWipe, wipeRecords } from '../../src/features/backup/backup';
import { clearCapturedPhotos } from '../../src/features/ingestion/cameraBuffer';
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
  const { db, prefs, garments, ingestion, outfits, planner } = useDb();
  const { busy, run } = useAction();
  const undo = useUndo();
  const [choosingPassword, setChoosingPassword] = useState(false);
  const [unlocking, setUnlocking] = useState<{ file: BackupFile; error?: string } | null>(null);
  /** What the whole app is waiting for: nothing else may write while the data is being swapped. */
  const [working, setWorking] = useState<string | null>(null);
  const version = (Constants.expoConfig?.version as string | undefined) ?? '1.0.0';

  const fetcher = useCallback(async () => {
    const [lastBackup, appearance, pref, laundry, imported, owned, g, i, o, schema, sampled] = await Promise.all([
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
      hasSample(db),
    ]);
    return { lastBackup, appearance: appearance ?? 'system', confirmImports: pref !== 'false', autoLaundry: laundry === 'true', imported, owned, garments: g, photos: i, outfits: o, schema: schema?.user_version ?? 0, sampled };
  }, [db, prefs, garments, ingestion, outfits]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const blocking = async <T,>(message: string, action: () => Promise<T>): Promise<T> => {
    setWorking(message);
    try {
      return await action();
    } finally {
      setWorking(null);
      dataChanged();
    }
  };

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
      let manifest;
      try {
        manifest = await openBackup(file, password);
      } catch (e) {
        if (!password) {
          discard(file);
          throw e;
        }
        // Most likely a typing slip: ask again for the same file.
        setUnlocking({ file, error: errorText(e) });
        return;
      }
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
              () => discard(file),
            ),
        },
      ]);
    }, 'Can’t use that file');

  const add = (file: BackupFile, password: string) =>
    run(async () => {
      undo.flush();
      const added = await blocking('Adding from your backup', async () => {
        // Whatever is already here wins, so made-up days and clothes would keep the real ones out.
        if (await hasSample(db)) await clearSample(repos);
        return addFromBackup(db, file, password);
      });
      const lists = added.packingLists > 0 ? `, ${plural(added.packingLists, 'packing list')}` : '';
      Alert.alert('Added', `${plural(added.garments, 'garment')}, ${plural(added.outfits, 'outfit')}, ${plural(added.wears, 'wear record')}${lists}.${data.sampled ? '\n\nThe sample clothes were taken out first.' : ''}`);
    }, 'Could not add the backup. Your own records were not changed');

  const replace = (file: BackupFile, password: string) =>
    run(async () => {
      // A pending undo must not put old records into the restored data.
      undo.flush();
      await blocking('Restoring your backup', async () => {
        const manifest = await replaceWithBackup(db, file, password);
        // The data is swapped by now: a failure here must not say that nothing was changed.
        await prefs.set('last_backup_at', manifest.exportedAt).catch(() => {});
        applyAppearance(await prefs.get('appearance').catch(() => null));
      });
      Alert.alert('Restored', 'Your wardrobe was restored from the backup.');
    }, 'Restore failed — your data was not changed');

  const restore = () =>
    run(async () => {
      const picked = await pickBackup();
      if (!picked) return;
      if (picked.encrypted) setUnlocking({ file: picked.file });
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

  const repos = { db, garments, outfits, planner };
  const addSample = () =>
    void run(async () => {
      // A pending delete could be of these same clothes: finish it before adding them again.
      undo.flush();
      await loadSample(repos);
      reload();
      Alert.alert('Sample clothes added');
    }, 'Could not add the sample');
  const removeSample = () =>
    confirmDestructive(
      'Remove sample clothes?',
      'The sample clothes, outfits, days and plans go. Anything you changed, and clothes you use in your own outfits, days, plans or packing lists, stay.',
      'Remove',
      () =>
        void run(async () => {
          undo.flush();
          const kept = await clearSample(repos);
          reload();
          Alert.alert('Sample clothes removed', kept ? 'Some stayed because you changed them or use them in your own records.' : undefined);
        }, 'Could not remove the sample'),
    );

  const wipe = () =>
    confirmDestructive('Delete all data?', 'Every garment, photo, outfit, plan and wear record on this device. Back up first if you may want them.', 'Continue', () =>
      confirmDestructive('This cannot be undone', 'Delete everything now?', 'Delete everything', () =>
        void run(async () => {
          undo.flush();
          await blocking('Deleting everything', async () => {
            await wipeRecords(db);
            applyAppearance(null);
            // Shots waiting to be imported point at files that go next.
            clearCapturedPhotos();
            await finishWipe(db, ImageService);
          });
        }, 'Could not delete'),
      ),
    );

  return (
    <Screen scroll>
      <ScreenHeader rule title="Profile" />

      <Section index={0} title="Backup" note="Your data exists only on this device. A backup is one file with your records and photos, saved wherever you choose.">
        <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md }}>
          <AppText variant="label" color={backup.due ? t.warn : t.text}>{backup.label}</AppText>
          <Button title="Back up now" onPress={() => setChoosingPassword(true)} loading={busy} />
        </View>
        <ActionRow icon="refresh-outline" title="Restore from backup" onPress={() => void restore()} disabled={busy} last />
      </Section>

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
        error={unlocking?.error}
        onClose={() => {
          if (unlocking) discard(unlocking.file);
          setUnlocking(null);
        }}
        onSubmit={(password) => {
          const file = unlocking?.file;
          setUnlocking(null);
          if (file) void preview(file, password);
        }}
      />

      {/* No way to close it: the wardrobe is half way between two states until the work ends. */}
      <Modal visible={working != null} transparent animationType="none" onRequestClose={() => {}}>
        <View style={{ flex: 1, backgroundColor: t.scrim, justifyContent: 'center', padding: spacing.xl }}>
          <Card style={{ alignItems: 'center', gap: spacing.md }}>
            <ActivityIndicator size="large" color={t.accent} />
            <View accessible accessibilityLiveRegion="polite" style={{ gap: spacing.xs }}>
              <AppText variant="heading" style={{ textAlign: 'center' }}>{working}</AppText>
              <AppText variant="body" color={t.muted} style={{ textAlign: 'center' }}>Keep the app open until this is done.</AppText>
            </View>
          </Card>
        </View>
      </Modal>

      <Section index={1} title="Export" note="A spreadsheet you can open anywhere. Only the records are written. Photos stay on this device.">
        <ActionRow icon="shirt-outline" title="Export garments (CSV)" onPress={() => void exportSheet('garments')} disabled={busy} />
        <ActionRow icon="calendar-outline" title="Export wear log (CSV)" onPress={() => void exportSheet('wears')} disabled={busy} last />
      </Section>

      <Section index={2} title="Wardrobe">
        <ActionRow icon="bar-chart-outline" title="Insights" onPress={() => router.push('/insights')} />
        <ActionRow icon="images-outline" title="Imported photos" onPress={() => router.push('/ingest/history')} last />
      </Section>

      <FadeIn index={3}>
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
            trackColor={{ true: t.accent, false: t.controlBorder }}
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
            trackColor={{ true: t.accent, false: t.controlBorder }}
          />
        </View>
      </Card>
      </FadeIn>

      <Section index={4} title="Sample wardrobe" note="A dozen made-up clothes, with outfits and days, to try the app with. You can take them out again.">
        <ActionRow icon="add-circle-outline" title="Add sample clothes" onPress={addSample} disabled={busy} last={!data.sampled} />
        {data.sampled ? <ActionRow icon="remove-circle-outline" title="Remove sample clothes" onPress={removeSample} disabled={busy} last /> : null}
      </Section>

      <FadeIn index={5}>
      <Card style={{ paddingVertical: spacing.lg }}>
        <SectionHeader title="Storage" />
        <Rule style={{ marginTop: spacing.sm }} />
        <Row label="Imported photos" value={`${data.photos} · ${formatBytes(data.imported)}`} />
        <Row label="Garment photos" value={formatBytes(data.owned)} />
        <Row label="Garments" value={String(data.garments)} />
        <Row label="Outfits" value={String(data.outfits)} last />
      </Card>
      </FadeIn>

      <Section index={6} title="About" note="No account, no cloud, no tracking. Photos and records stay on this device unless you export them yourself.">
        <View style={{ paddingHorizontal: spacing.lg }}>
          <Row label="Version" value={version} />
          <Row label="Database schema" value={`v${data.schema}`} />
        </View>
        <ActionRow icon="shield-checkmark-outline" title="Privacy and licences" onPress={() => router.push('/about')} last />
      </Section>

      <Card padded={false}>
        <ActionRow icon="trash-outline" title="Delete all data" tone="danger" onPress={wipe} disabled={busy} last />
      </Card>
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

/** A titled card whose rows run to its edges. */
function Section({ index, title, note, children }: { index: number; title: string; note?: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <FadeIn index={index}>
      <Card padded={false} style={{ paddingTop: spacing.lg, gap: spacing.sm }}>
        <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm }}>
          <SectionHeader title={title} />
          {note ? <AppText variant="caption" color={t.muted}>{note}</AppText> : null}
        </View>
        <View>{children}</View>
      </Card>
    </FadeIn>
  );
}
