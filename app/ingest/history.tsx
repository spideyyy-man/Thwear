import React, { useCallback, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Card, EmptyState, Screen } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';
import { uiLabelForStatus } from '../../src/detection';
import type { DetectionStatus } from '../../src/detection/types';
import type { IngestionRecord } from '../../src/features/ingestion/types';

export default function HistoryScreen() {
  const t = useTheme();
  const router = useRouter();
  const { ingestion } = useDb();
  const [items, setItems] = useState<IngestionRecord[]>([]);
  // Headline uses the same authoritative IngestionRepository.count() as Home and Profile, so the
  // imported-photo count is identical everywhere (list() is page-limited and must not drive the total).
  const [total, setTotal] = useState(0);

  const load = useCallback(() => {
    let active = true;
    void Promise.all([ingestion.list(), ingestion.count()]).then(([rows, n]) => {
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
          message="Photos you import will appear here with their detection status."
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
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl }}
        showsVerticalScrollIndicator={false}
        initialNumToRender={10}
        windowSize={5}
        removeClippedSubviews
        ListHeaderComponent={
          <AppText variant="caption" color={t.muted}>
            {total} imported photo{total === 1 ? '' : 's'} · detection isn’t trained yet, so each shows NOT FOUND. Tap
            one to add it to your closet.
          </AppText>
        }
        renderItem={({ item: r }) => (
          <Pressable
            onPress={() =>
              router.push({ pathname: '/garment/new', params: { ingestionId: r.id, imagePath: r.original_path } })
            }
            style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
          >
            <Card style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
              <Image source={{ uri: r.original_path }} style={{ width: 56, height: 56, borderRadius: 10 }} contentFit="cover" />
              <View style={{ flex: 1 }}>
                <AppText variant="label">{r.source === 'camera' ? 'Camera' : 'Gallery'}</AppText>
                <AppText variant="caption" color={t.muted}>{new Date(r.created_at).toLocaleString()}</AppText>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                  <Ionicons name="add-circle-outline" size={13} color={t.accent} />
                  <AppText variant="caption" color={t.accent}>Add to closet</AppText>
                </View>
              </View>
              <View style={{ alignItems: 'flex-end', gap: spacing.sm }}>
                <Badge
                  label={uiLabelForStatus(r.detection_status as DetectionStatus)}
                  tone={r.detection_status === 'MODEL_UNAVAILABLE' ? 'warn' : 'neutral'}
                />
                <Ionicons name="chevron-forward" size={16} color={t.muted} />
              </View>
            </Card>
          </Pressable>
        )}
      />
    </Screen>
  );
}
