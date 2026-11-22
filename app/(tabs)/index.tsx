import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, Screen, SectionHeader, StatTile } from '../../src/components/ui';
import { radius, spacing, useTheme } from '../../src/theme';
import { prettyName } from '../../src/taxonomy/taxonomy';
import type { MacroCount } from '../../src/features/garments/types';
import type { IngestionRecord } from '../../src/features/ingestion/types';

export default function HomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, ingestion, outfits } = useDb();
  const [counts, setCounts] = useState({ garments: 0, ingested: 0, outfits: 0, pending: 0 });
  const [byMacro, setByMacro] = useState<MacroCount[]>([]);
  const [recent, setRecent] = useState<IngestionRecord[]>([]);

  const load = useCallback(() => {
    let active = true;
    (async () => {
      const [g, i, o, pending, m, r] = await Promise.all([
        garments.count(),
        ingestion.count(),
        outfits.count(),
        ingestion.countWithoutGarment(),
        garments.countByMacro(),
        ingestion.list(8, 0),
      ]);
      if (active) {
        setCounts({ garments: g, ingested: i, outfits: o, pending });
        setByMacro(m);
        setRecent(r);
      }
    })();
    return () => {
      active = false;
    };
  }, [garments, ingestion, outfits]);

  useFocusEffect(load);

  const isNew = counts.garments === 0 && counts.ingested === 0;
  const maxMacro = byMacro.reduce((acc, m) => Math.max(acc, m.n), 0);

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

          {/* Unfinished work: imported photos that haven't become garments yet. */}
          {counts.pending > 0 ? (
            <Pressable onPress={() => router.push('/ingest/history')}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderColor: t.accent }}>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: radius.pill,
                    backgroundColor: t.bgElevated,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="sparkles-outline" size={20} color={t.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <AppText variant="label">Finish adding your photos</AppText>
                  <AppText variant="caption" color={t.muted}>
                    {counts.pending} imported photo{counts.pending === 1 ? '' : 's'} not in your closet yet.
                  </AppText>
                </View>
                <Ionicons name="chevron-forward" size={18} color={t.muted} />
              </Card>
            </Pressable>
          ) : null}

          {/* Recent imports. */}
          {recent.length > 0 ? (
            <Card>
              <SectionHeader
                title="Recent imports"
                action={<Button title="See all" variant="ghost" onPress={() => router.push('/ingest/history')} />}
              />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: spacing.sm, marginTop: spacing.md }}
              >
                {recent.map((r) => (
                  <Pressable key={r.id} onPress={() => router.push({ pathname: '/ingest/photo/[id]', params: { id: r.id } })}>
                    <Image
                      source={{ uri: r.original_path }}
                      style={{ width: 72, height: 72, borderRadius: radius.md, borderWidth: 1, borderColor: t.border }}
                      contentFit="cover"
                    />
                  </Pressable>
                ))}
              </ScrollView>
            </Card>
          ) : null}

          <Card>
            <SectionHeader title="Category distribution" />
            <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
              {byMacro.length === 0 ? (
                <AppText variant="body" color={t.muted}>No categorised garments yet.</AppText>
              ) : (
                byMacro.map((m) => (
                  <View key={String(m.macro_category_id)} style={{ gap: 4 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <AppText variant="body">{prettyName(m.parent_category ?? 'uncategorised')}</AppText>
                      <AppText variant="label" color={t.muted}>{m.n}</AppText>
                    </View>
                    {/* Simple distribution bar — proportion of the largest category. */}
                    <View style={{ height: 6, borderRadius: 3, backgroundColor: t.bgElevated, overflow: 'hidden' }}>
                      <View
                        style={{
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: t.accent,
                          width: `${maxMacro ? (m.n / maxMacro) * 100 : 0}%`,
                        }}
                      />
                    </View>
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
