import React, { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Rule, TextField, useReducedMotion } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { numeric, radius, spacing, useTheme } from '../theme';
import { garmentLabel } from '../features/garments/display';
import { classById, prettyName } from '../taxonomy/taxonomy';
import type { Garment } from '../features/garments/types';

/**
 * Full-screen, virtualised, searchable garment chooser. Used for outfits and, with a `footer`,
 * for logging a wear without a saved outfit — the caller owns the confirm action.
 */
export function GarmentPicker({
  visible,
  garments,
  selected,
  onToggle,
  onClose,
  title = 'Choose garments',
  countLabel = (n) => `${n} in outfit`,
  footer,
}: {
  visible: boolean;
  garments: Garment[];
  selected: string[];
  onToggle: (id: string) => void;
  onClose: () => void;
  title?: string;
  countLabel?: (count: number) => string;
  footer?: React.ReactNode;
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
        <View style={{ padding: spacing.lg, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md }}>
            <AppText variant="title" header style={{ flex: 1 }}>{title}</AppText>
            <Button title="Done" onPress={onClose} />
          </View>
          <AppText variant="caption" color={t.muted} style={numeric}>
            {countLabel(selected.length)}
          </AppText>
          <Rule />
          <TextField value={q} onChangeText={setQ} placeholder="Search garments" />
          {footer}
        </View>
        <FlatList
          data={shown}
          extraData={selected}
          keyExtractor={(g) => g.id}
          numColumns={3}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={15}
          windowSize={5}
          columnWrapperStyle={{ gap: spacing.sm }}
          contentContainerStyle={{ padding: spacing.lg, paddingTop: 0, gap: spacing.sm }}
          ListEmptyComponent={
            <AppText variant="body" color={t.muted}>
              No garments match.
            </AppText>
          }
          renderItem={({ item: g }) => {
            const on = chosen.has(g.id);
            return (
              <Pressable
                onPress={() => onToggle(g.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={garmentLabel(g)}
                style={{ width: '31%', gap: spacing.xs }}
              >
                <View style={{ borderWidth: 1, borderColor: on ? t.accent : t.border, borderRadius: radius.md, overflow: 'hidden' }}>
                  <GarmentThumb uri={g.image_path} style={{ borderRadius: 0 }} />
                  {on ? (
                    <View
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        backgroundColor: t.accent,
                        borderRadius: radius.pill,
                        width: 22,
                        height: 22,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Ionicons name="checkmark" size={14} color={t.onAccent} />
                    </View>
                  ) : null}
                </View>
                <AppText variant="caption" numberOfLines={1} color={on ? t.text : t.muted}>
                  {garmentLabel(g)}
                </AppText>
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
