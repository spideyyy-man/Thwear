import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Rule, TextField, useReducedMotion } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { useDb } from '../providers/DatabaseProvider';
import { numeric, radius, spacing, useTheme } from '../theme';
import { garmentLabel } from '../features/garments/display';
import { classById, prettyName } from '../taxonomy/taxonomy';
import type { Garment } from '../features/garments/types';

/**
 * Full-screen, virtualised, searchable garment chooser. Used for outfits and, with a `footer`,
 * for logging a wear without a saved outfit. With a footer the caller owns the confirm action, so
 * closing means Cancel: `onClose` should ask before dropping picks (see `cancelEdit`).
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
  const { garments: repo } = useDb();
  const [q, setQ] = useState('');
  // Brand is not on the garment itself, so the closet's own search supplies those matches.
  const [found, setFound] = useState<{ q: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!visible) setQ(''); // the next pick must not open on an old, filtered list
  }, [visible]);
  useEffect(() => {
    const search = q.trim();
    if (!search) return;
    let active = true;
    const timer = setTimeout(() => {
      repo.query({ search, limit: -1 }).then(
        (rows) => active && setFound({ q: search, ids: new Set(rows.map((g) => g.id)) }),
        () => {}, // names, colours and categories are still matched below
      );
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [q, repo]);
  const shown = useMemo(() => {
    const query = q.trim().toLowerCase();
    if (!query) return garments;
    const ids = found?.q === q.trim() ? found.ids : null;
    return garments.filter((g) =>
      ids?.has(g.id) ||
      `${garmentLabel(g)} ${g.color ?? ''} ${prettyName(classById(g.class_id ?? -1)?.name ?? '')}`.toLowerCase().includes(query),
    );
  }, [garments, q, found]);
  const chosen = new Set(selected);

  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={{ padding: spacing.lg, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.md }}>
            <AppText variant="title" header style={{ flex: 1 }}>{title}</AppText>
            <Button title={footer ? 'Cancel' : 'Done'} variant={footer ? 'ghost' : 'primary'} onPress={onClose} />
          </View>
          <AppText variant="caption" color={t.muted} style={numeric}>
            {countLabel(selected.length)}
          </AppText>
          <Rule />
          <TextField value={q} onChangeText={setQ} placeholder="Search garments" clearable />
          {footer}
        </View>
        <FlatList
          data={shown}
          extraData={selected}
          keyExtractor={(g) => g.id}
          numColumns={3}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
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
            const status = g.in_laundry ? 'In laundry' : g.available ? null : 'Unavailable';
            // An unnamed garment's label already ends with its category.
            const category = g.name.trim() ? prettyName(classById(g.class_id ?? -1)?.name ?? '') : '';
            return (
              <Pressable
                onPress={() => onToggle(g.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={[garmentLabel(g), category, status].filter(Boolean).join(', ')}
                style={{ width: '31%', gap: spacing.xs }}
              >
                <View style={{ borderWidth: 1, borderColor: on ? t.accent : t.border, borderRadius: radius.md, overflow: 'hidden' }}>
                  <GarmentThumb uri={g.image_path} style={{ borderRadius: 0, borderWidth: 0 }} />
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
                {status ? <AppText variant="caption" numberOfLines={1} color={t.warn}>{status}</AppText> : null}
              </Pressable>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}
