import React, { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, TextField, useReducedMotion } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { radius, spacing, useTheme } from '../theme';
import { garmentLabel } from '../features/garments/display';
import { classById, prettyName } from '../taxonomy/taxonomy';
import type { Garment } from '../features/garments/types';

/** Full-screen, virtualised, searchable garment chooser. */
export function GarmentPicker({
  visible,
  garments,
  selected,
  onToggle,
  onClose,
}: {
  visible: boolean;
  garments: Garment[];
  selected: string[];
  onToggle: (id: string) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return garments;
    return garments.filter((g) =>
      `${garmentLabel(g)} ${g.color ?? ''} ${prettyName(classById(g.class_id ?? -1)?.name ?? '')}`.toLowerCase().includes(query),
    );
  }, [garments, q]);
  const chosen = new Set(selected);

  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ padding: spacing.lg, gap: spacing.md }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <AppText variant="title">{selected.length} in outfit</AppText>
            <Button title="Done" onPress={onClose} />
          </View>
          <TextField value={q} onChangeText={setQ} placeholder="Search garments" />
        </View>
        <FlatList
          data={shown}
          extraData={selected}
          keyExtractor={(g) => g.id}
          numColumns={3}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={15}
          windowSize={5}
          columnWrapperStyle={{ gap: spacing.md }}
          contentContainerStyle={{ padding: spacing.lg, paddingTop: 0, gap: spacing.md }}
          ListEmptyComponent={<AppText variant="body" color={t.muted}>No garments match.</AppText>}
          renderItem={({ item: g }) => {
            const on = chosen.has(g.id);
            return (
              <Pressable
                onPress={() => onToggle(g.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={garmentLabel(g)}
                style={{ width: '31%' }}
              >
                <GarmentThumb uri={g.image_path} style={{ borderWidth: 2, borderColor: on ? t.accent : t.border }} />
                {on ? (
                  <View style={{ position: 'absolute', top: 4, right: 4, backgroundColor: t.accent, borderRadius: radius.pill, padding: 2 }}>
                    <Ionicons name="checkmark" size={14} color={t.onAccent} />
                  </View>
                ) : null}
                <AppText variant="caption" numberOfLines={1} style={{ marginTop: 4 }}>{garmentLabel(g)}</AppText>
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
