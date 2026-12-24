import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, Chip, EmptyState, LoadingView, Screen } from '../src/components/ui';
import { OutfitComposition } from '../src/components/OutfitComposition';
import { LoadError, useAction, useLoad } from '../src/components/screen-helpers';
import { spacing, useTheme } from '../src/theme';
import { newId, nowIso } from '../src/services/ids';
import { garmentLabel } from '../src/features/garments/display';
import { shuffleOutfit } from '../src/features/outfits/shuffle';
import { formatDay, toDateKey } from '../src/features/planner/dates';
import { classById } from '../src/taxonomy/taxonomy';

export default function ShuffleScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, outfits, planner } = useDb();
  const [outerwear, setOuterwear] = useState(false);
  // Bumped to draw again; the draw itself is remembered so re-renders do not reshuffle.
  const [round, setRound] = useState(0);
  const { busy, run } = useAction();

  const fetcher = useCallback(async () => {
    const [clothes, worn] = await Promise.all([garments.query({ availableOnly: true, limit: -1 }), planner.lastWornByGarment()]);
    return clothes.map((g) => ({
      ...g,
      macro: (g.class_id ? classById(g.class_id)?.macro_category_id : null) ?? 0,
      lastWorn: worn.get(g.id) ?? null,
    }));
  }, [garments, planner]);
  const { data, error, reload } = useLoad(fetcher);

  const look = React.useMemo(() => (data && round >= 0 ? shuffleOutfit(data, Math.random, outerwear) : []), [data, outerwear, round]);

  if (error) return <Screen><LoadError message={error} onRetry={reload} /></Screen>;
  if (!data) return <LoadingView />;

  const save = () =>
    void run(async () => {
      const id = newId();
      const ts = nowIso();
      await outfits.create(
        { id, name: `Shuffle ${formatDay(toDateKey(new Date()))}`, notes: null, occasion: null, created_at: ts, updated_at: ts },
        look.map((g) => g.id),
      );
      router.replace(`/outfit/${id}`);
    }, 'Could not save the outfit');

  return (
    <Screen scroll>
      {look.length === 0 ? (
        <EmptyState
          icon="shuffle-outline"
          title="Not enough to shuffle"
          message="Add a top and a bottom, or a dress, and make sure they are not in the laundry."
          action={<Button title="Add a garment" onPress={() => router.push('/garment/new')} />}
        />
      ) : (
        <View style={{ gap: spacing.lg }}>
          <Card padded={false} style={{ padding: spacing.sm }}>
            <OutfitComposition garments={look} />
          </Card>
          <View accessibilityLiveRegion="polite">
            <AppText variant="body" color={t.muted}>
              {look.map(garmentLabel).join(' · ')}
            </AppText>
          </View>
          <View style={{ flexDirection: 'row' }}>
            <Chip label="Add a layer" selected={outerwear} onPress={() => setOuterwear((v) => !v)} />
          </View>
          <Button title="Shuffle again" onPress={() => setRound((n) => n + 1)} />
          <Button title="Save as outfit" variant="secondary" onPress={save} disabled={busy || look.length < 2} />
          <AppText variant="caption" color={t.muted}>
            Picks clean, available clothes and leans towards the ones you have not worn lately.
          </AppText>
        </View>
      )}
    </Screen>
  );
}
