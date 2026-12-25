import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useDb } from '../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, Rule, Screen, SectionHeader, Skeleton, TextField } from '../src/components/ui';
import { GarmentThumb } from '../src/components/GarmentThumb';
import { OutfitComposition } from '../src/components/OutfitComposition';
import { FadeIn, PressableScale } from '../src/components/motion';
import { LoadError, useLoad } from '../src/components/screen-helpers';
import { numeric, spacing, useTheme } from '../src/theme';
import { garmentLabel } from '../src/features/garments/display';
import { classById, prettyName } from '../src/taxonomy/taxonomy';
import type { Garment } from '../src/features/garments/types';
import type { OutfitSummary } from '../src/features/outfits/types';

interface Results {
  term: string;
  garments: Garment[];
  outfits: OutfitSummary[];
}

/** How many matches of each kind to draw before the list stops; the count line says there are more. */
const LIMIT = 25;

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? '' : 's'}`;

/**
 * One search across the whole wardrobe: garments by name, colour, category and brand, and outfits by
 * name and notes. Both queries already exist for the closet and the outfit list, so nothing is stored
 * or indexed twice. Results appear after a short pause in typing to keep big wardrobes smooth.
 */
export default function SearchScreen() {
  const t = useTheme();
  const router = useRouter();
  const { garments, outfits } = useDb();
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const typed = query.trim();
  useEffect(() => {
    if (!typed) return setTerm('');
    const timer = setTimeout(() => setTerm(typed), 180);
    return () => clearTimeout(timer);
  }, [typed]);

  const fetcher = useCallback(async (): Promise<Results | null> => {
    if (!term) return null;
    const [g, o] = await Promise.all([garments.query({ search: term, sort: 'recent', limit: -1 }), outfits.listSummaries({ search: term })]);
    return { term, garments: g, outfits: o };
  }, [term, garments, outfits]);
  const { data: results, error, reload } = useLoad(fetcher);

  // Said once per search, not again each time the same results are refreshed.
  const announced = useRef('');
  useEffect(() => {
    if (announced.current === (results?.term ?? '')) return;
    announced.current = results?.term ?? '';
    if (!results) return;
    const found = [
      results.garments.length && count(results.garments.length, 'garment'),
      results.outfits.length && count(results.outfits.length, 'outfit'),
    ].filter(Boolean).join(', ');
    AccessibilityInfo.announceForAccessibility?.(found || 'Nothing matches');
  }, [results]);

  // A finished search for an older term must not be shown under a newer one.
  const current = results && results.term === typed ? results : null;
  const shownGarments = current?.garments.slice(0, LIMIT) ?? [];
  const shownOutfits = current?.outfits.slice(0, LIMIT) ?? [];
  const empty = current != null && current.garments.length === 0 && current.outfits.length === 0;

  const garmentRow = (g: Garment, i: number) => {
    const category = g.class_id ? prettyName(classById(g.class_id)?.name ?? 'unknown') : 'Uncategorised';
    const parts = [category, g.color].filter(Boolean).join(' · ');
    return (
      <React.Fragment key={g.id}>
        {i > 0 ? <Rule /> : null}
        <PressableScale
          onPress={() => router.push(`/garment/${g.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`${garmentLabel(g)}, ${parts}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md }}
        >
          <GarmentThumb uri={g.image_path} style={{ width: 48 }} />
          <View style={{ flex: 1, gap: spacing.xxs }}>
            <AppText variant="body" numberOfLines={1}>{garmentLabel(g)}</AppText>
            <AppText variant="caption" color={t.muted} numberOfLines={1}>{parts}</AppText>
          </View>
          {g.in_laundry ? <AppText variant="caption" color={t.warn}>Laundry</AppText> : null}
          <Ionicons name="chevron-forward" size={15} color={t.faint} accessibilityElementsHidden importantForAccessibility="no" />
        </PressableScale>
      </React.Fragment>
    );
  };

  const outfitRow = (o: OutfitSummary, i: number) => (
    <React.Fragment key={o.id}>
      {i > 0 ? <Rule /> : null}
      <PressableScale
        onPress={() => router.push(`/outfit/${o.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`${o.name}, ${o.garment_count} garment${o.garment_count === 1 ? '' : 's'}`}
        style={{ gap: spacing.sm, paddingVertical: spacing.md }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }}>
          <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>{o.name}</AppText>
          <AppText variant="caption" color={t.muted} style={numeric}>
            {o.garment_count} garment{o.garment_count === 1 ? '' : 's'}
          </AppText>
        </View>
        <OutfitComposition garments={o.garments} />
      </PressableScale>
    </React.Fragment>
  );

  return (
    <Screen scroll>
      <FadeIn style={{ gap: spacing.lg }}>
        <AppText variant="lede" color={t.muted}>Garments and outfits, on this device</AppText>
        <TextField
          clearable
          value={query}
          onChangeText={setQuery}
          placeholder="Name, colour, brand or outfit"
          label="Search your wardrobe"
          autoFocus
          autoCapitalize="none"
        />

        {error && typed ? <LoadError message={error} onRetry={reload} /> : null}

        {typed === '' ? (
          <Card style={{ gap: spacing.sm }}>
            <AppText variant="body">Find anything you own.</AppText>
            <AppText variant="caption" color={t.muted}>
              Type part of a name, a colour, a brand, a category, or an outfit’s name or notes.
            </AppText>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title="Browse the closet" variant="secondary" onPress={() => router.dismissTo('/closet')} style={{ flex: 1 }} />
            </View>
          </Card>
        ) : empty ? (
          <EmptyState
            icon="search-outline"
            title="Nothing matches"
            message={`No garment or outfit matches “${typed}”.`}
            action={<Button title="Clear search" variant="secondary" onPress={() => setQuery('')} />}
          />
        ) : !current ? error ? null : (
          <View style={{ gap: spacing.sm }}>
            <Skeleton height={62} />
            <Skeleton height={62} />
            <Skeleton height={62} />
          </View>
        ) : (
          <>
            {current.garments.length > 0 ? (
              <View>
                <SectionHeader
                  title="Garments"
                  action={<AppText variant="caption" color={t.muted} style={numeric}>{current.garments.length}</AppText>}
                />
                <Rule />
                {shownGarments.map(garmentRow)}
                {current.garments.length > LIMIT ? (
                  <AppText variant="caption" color={t.muted} style={{ paddingTop: spacing.sm }}>
                    Showing the first {LIMIT}. Add another word to narrow it down.
                  </AppText>
                ) : null}
              </View>
            ) : null}

            {current.outfits.length > 0 ? (
              <View>
                <SectionHeader
                  title="Outfits"
                  action={<AppText variant="caption" color={t.muted} style={numeric}>{current.outfits.length}</AppText>}
                />
                <Rule />
                {shownOutfits.map(outfitRow)}
                {current.outfits.length > LIMIT ? (
                  <AppText variant="caption" color={t.muted} style={{ paddingTop: spacing.sm }}>
                    Showing the first {LIMIT}. Add another word to narrow it down.
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </>
        )}
      </FadeIn>
    </Screen>
  );
}
