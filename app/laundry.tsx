import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Chip, EmptyState, LoadingView, Screen } from '../src/components/ui';
import { LoadError, useAction, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { nowIso } from '../src/services/ids';
import { garmentLabel, laundryAgeDays } from '../src/features/garments/display';

export default function LaundryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments } = useDb();
  const [picked, setPicked] = useState<string[]>([]);
  const { busy, run } = useAction();
  const fetcher = useCallback(() => garments.query({ laundryOnly: true, limit: -1 }), [garments]);
  const { data, error, reload } = useLoad(fetcher);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const chosen = data.filter((g) => picked.includes(g.id)).map((g) => g.id);
  const markClean = (ids: string[]) =>
    void run(async () => {
      await garments.setAvailableMany(ids, true, nowIso());
      setPicked([]);
      reload();
    }, 'Could not update the laundry');

  if (data.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon="water-outline"
          title="Nothing in the wash"
          message="Clothes you mark as in laundry are listed here."
          action={<Button title="Open closet" onPress={() => router.push('/closet')} />}
        />
      </Screen>
    );
  }

  return (
    <Screen
      scroll
      footer={
        <Button
          title={chosen.length ? `Mark ${chosen.length} clean` : 'Mark all clean'}
          loading={busy}
          onPress={() => markClean(chosen.length ? chosen : data.map((g) => g.id))}
        />
      }
    >
      <AppText variant="caption" color={t.muted}>Tap the clothes that are clean again.</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {data.map((g) => {
          const days = laundryAgeDays(g.laundry_since);
          return (
            <Chip
              key={g.id}
              label={days ? `${garmentLabel(g)} · ${days}d` : garmentLabel(g)}
              selected={picked.includes(g.id)}
              onPress={() => setPicked((p) => (p.includes(g.id) ? p.filter((x) => x !== g.id) : [...p, g.id]))}
            />
          );
        })}
      </View>
    </Screen>
  );
}
