import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Badge, Button, Card, EmptyState, Screen, ScreenHeader, Skeleton } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';
import type { Outfit } from '../../src/features/outfits/types';

export default function CreateScreen() {
  const t = useTheme();
  const router = useRouter();
  const { outfits } = useDb();
  const [items, setItems] = useState<Outfit[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(() => {
    let active = true;
    outfits.list().then((rows) => {
      if (active) {
        setItems(rows);
        setLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, [outfits]);

  useFocusEffect(load);

  return (
    <Screen scroll>
      <ScreenHeader
        title="Outfits"
        action={<Button title="+ New outfit" onPress={() => router.push('/outfit/new')} />}
      />

      {!loaded ? (
        <View style={{ gap: spacing.md }}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} height={92} />
          ))}
        </View>
      ) : items.length === 0 ? (
        <EmptyState
          icon="albums-outline"
          title="No outfits yet"
          message="Combine garments from your closet into outfits you can revisit. You’ll need at least two garments."
          action={<Button title="Create your first outfit" onPress={() => router.push('/outfit/new')} />}
        />
      ) : (
        items.map((o) => (
          <Pressable key={o.id} onPress={() => router.push(`/outfit/${o.id}`)}>
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                <AppText variant="heading">{o.name}</AppText>
                {o.occasion ? <Badge label={o.occasion} tone="neutral" /> : null}
              </View>
              {o.notes ? (
                <AppText variant="body" color={t.muted} numberOfLines={2} style={{ marginTop: 2 }}>
                  {o.notes}
                </AppText>
              ) : null}
              <AppText variant="caption" color={t.muted} style={{ marginTop: spacing.sm }}>
                Updated {new Date(o.updated_at).toLocaleDateString()}
              </AppText>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
