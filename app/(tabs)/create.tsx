import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useDb } from '../../src/providers/DatabaseProvider';
import { AppText, Button, Card, EmptyState, Screen, ScreenHeader } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';
import type { Outfit } from '../../src/features/outfits/types';

export default function CreateScreen() {
  const t = useTheme();
  const router = useRouter();
  const { outfits } = useDb();
  const [items, setItems] = useState<Outfit[]>([]);

  const load = useCallback(() => {
    let active = true;
    outfits.list().then((rows) => active && setItems(rows));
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

      {items.length === 0 ? (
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
              <AppText variant="heading">{o.name}</AppText>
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
