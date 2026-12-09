import React, { useCallback, useState } from 'react';
import { FlatList, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Card, EmptyState, Rule, Screen } from '../../src/components/ui';
import { GarmentThumb } from '../../src/components/GarmentThumb';
import { numeric, radius, spacing, useTheme } from '../../src/theme';
import { PressableScale } from '../../src/components/motion';
import type { IngestionListItem } from '../../src/features/ingestion/types';

export default function HistoryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { ingestion } = useDb();
  const [items, setItems] = useState<IngestionListItem[]>([]);
  // Headline uses the same authoritative IngestionRepository.count() as Home and Profile, so the
  // imported-photo count is identical everywhere.
  const [total, setTotal] = useState(0);

  const load = useCallback(() => {
    let active = true;
    void Promise.all([ingestion.list(-1), ingestion.count()]).then(([rows, n]) => {
      if (!active) return;
      setItems(rows);
      setTotal(n);
    });
    return () => {
      active = false;
    };
  }, [ingestion]);

  useFocusEffect(load);

  if (items.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon="time-outline"
          title="Nothing imported yet"
          message="Photos you import will appear here, ready to add to your closet."
        />
      </Screen>
    );
  }

  return (
    <Screen padded={false}>
      {/* Virtualized so a long import history stays smooth; the caption rides along as the header. */}
      <FlatList
        data={items}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm, paddingBottom: spacing.xxl }}
        showsVerticalScrollIndicator={false}
        initialNumToRender={10}
        windowSize={5}
        removeClippedSubviews
        ListHeaderComponent={
          <View style={{ gap: spacing.sm, marginBottom: spacing.xs }}>
            <AppText variant="caption" color={t.muted} style={numeric}>
              {total} imported photo{total === 1 ? '' : 's'}
            </AppText>
            <Rule />
          </View>
        }
        renderItem={({ item: r }) => (
          <PressableScale
            onPress={() => router.push({ pathname: '/ingest/photo/[id]', params: { id: r.id } })}
          >
            <Card style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center', paddingVertical: spacing.md }}>
              <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: radius.md, overflow: 'hidden' }}>
                <GarmentThumb uri={r.original_path} style={{ width: 56, borderRadius: 0 }} iconSize={20} />
              </View>
              <View style={{ flex: 1, gap: spacing.xxs }}>
                <AppText variant="label">{r.source === 'camera' ? 'Camera' : 'Gallery'}</AppText>
                <AppText variant="caption" color={t.muted} style={numeric}>{new Date(r.created_at).toLocaleString()}</AppText>
              </View>
              <View style={{ alignItems: 'flex-end', gap: spacing.sm }}>
                <Badge
                  label={r.garment_count ? `${r.garment_count} garment${r.garment_count === 1 ? '' : 's'}` : 'To add'}
                  tone={r.garment_count ? 'success' : 'warn'}
                />
                <Ionicons name="chevron-forward" size={16} color={t.faint} />
              </View>
            </Card>
          </PressableScale>
        )}
      />
    </Screen>
  );
}
