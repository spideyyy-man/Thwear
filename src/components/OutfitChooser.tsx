import React, { useCallback, useState } from 'react';
import { FlatList, Modal, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useDb } from '../providers/DatabaseProvider';
import { AppText, Button, Card, LoadingView, Rule, TextField, useReducedMotion } from './ui';
import { OutfitComposition } from './OutfitComposition';
import { PressableScale } from './motion';
import { LoadError, useLoad } from './screen-helpers';
import { spacing, useTheme } from '../theme';

/** Full-screen outfit chooser with pictures and search. Mount it only while it is open. */
export function OutfitChooser({
  title,
  onPick,
  onClose,
  action,
}: {
  title: string;
  onPick: (outfitId: string) => void;
  onClose: () => void;
  action?: React.ReactNode;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const { outfits } = useDb();
  const [q, setQ] = useState('');
  const { data, error, reload } = useLoad(useCallback(() => outfits.listSummaries(), [outfits]));
  const query = q.trim().toLowerCase();
  const shown = data?.filter((o) => `${o.name} ${o.occasion ?? ''} ${o.notes ?? ''}`.toLowerCase().includes(query));

  return (
    <Modal visible animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <AppText variant="title" header style={{ flex: 1 }}>{title}</AppText>
            <Button title="Close" variant="ghost" onPress={onClose} />
          </View>
          <Rule />
          <TextField value={q} onChangeText={setQ} placeholder="Search outfits" clearable />
          {action}
        </View>
        {error ? (
          <ScrollView contentContainerStyle={{ padding: spacing.lg }}><LoadError message={error} onRetry={reload} /></ScrollView>
        ) : !shown ? (
          <LoadingView />
        ) : (
          <FlatList
            data={shown}
            keyExtractor={(o) => o.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            initialNumToRender={6}
            windowSize={5}
            contentContainerStyle={{ padding: spacing.lg, gap: spacing.sm }}
            ListEmptyComponent={<AppText variant="body" color={t.muted}>No outfits match.</AppText>}
            renderItem={({ item: o }) => (
              <PressableScale
                onPress={() => onPick(o.id)}
                accessibilityRole="button"
                accessibilityLabel={o.occasion ? `${o.name}, ${o.occasion}` : o.name}
              >
                <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                  <View style={{ width: '55%' }}><OutfitComposition garments={o.garments} /></View>
                  <View style={{ flex: 1, gap: spacing.xxs }}>
                    <AppText variant="heading">{o.name}</AppText>
                    {o.occasion ? <AppText variant="caption" color={t.muted}>{o.occasion}</AppText> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={t.faint} />
                </Card>
              </PressableScale>
            )}
          />
        )}
      </SafeAreaView>
    </Modal>
  );
}
