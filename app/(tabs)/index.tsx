import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, Screen, SectionHeader, StatTile } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';
import { prettyName } from '../../src/taxonomy/taxonomy';
import type { MacroCount } from '../../src/features/garments/types';

export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, ingestion, outfits } = useDb();
  const [counts, setCounts] = useState({ garments: 0, ingested: 0, outfits: 0 });
  const [byMacro, setByMacro] = useState<MacroCount[]>([]);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const [g, i, o, m] = await Promise.all([
        garments.count(),
        ingestion.count(),
        outfits.count(),
        garments.countByMacro(),
      ]);
      if (active) {
        setCounts({ garments: g, ingested: i, outfits: o });
        setByMacro(m);
      }
    })();
    return () => {
      active = false;
    };
  }, [garments, ingestion, outfits]);

  useFocusEffect(load);

  const isNew = counts.garments === 0 && counts.ingested === 0;

  return (
    <Screen scroll>
      <View>
        <AppText variant="display">Wardrobe OS</AppText>
        <AppText variant="body" color={t.muted}>Your personal, local-first wardrobe.</AppText>
      </View>

      {isNew ? (
        <EmptyState
          icon="images-outline"
          title="Your wardrobe is empty"
          message="Start by importing photos of your clothes. Detection isn’t trained yet, so imported photos show NOT FOUND — you can still add garments manually."
          action={<Button title="Add photos" onPress={() => router.push('/ingest')} />}
        />
      ) : (
        <>
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <StatTile value={counts.garments} label="Garments" />
            <StatTile value={counts.outfits} label="Outfits" />
            <StatTile value={counts.ingested} label="Imported" />
          </View>

          <Card>
            <SectionHeader title="Category distribution" />
            <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
              {byMacro.length === 0 ? (
                <AppText variant="body" color={t.muted}>No categorised garments yet.</AppText>
              ) : (
                byMacro.map((m) => (
                  <View
                    key={String(m.macro_category_id)}
                    style={{ flexDirection: 'row', justifyContent: 'space-between' }}
                  >
                    <AppText variant="body">{prettyName(m.parent_category ?? 'uncategorised')}</AppText>
                    <AppText variant="label" color={t.muted}>{m.n}</AppText>
                  </View>
                ))
              )}
            </View>
          </Card>

          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <Button title="Add photos" onPress={() => router.push('/ingest')} style={{ flex: 1 }} />
            <Button title="Open closet" variant="secondary" onPress={() => router.push('/closet')} style={{ flex: 1 }} />
          </View>
        </>
      )}
    </Screen>
  );
}
