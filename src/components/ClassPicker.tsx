import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Rule, TextField, useReducedMotion } from './ui';
import { radius, spacing, useTheme } from '../theme';
import { GARMENT_CLASSES, MACRO_CATEGORIES, classById, prettyName } from '../taxonomy/taxonomy';

/**
 * Select a canonical garment class. Grouped by macro, searchable by its displayed name.
 *
 * Only real garment classes are offered. The special outcomes (other / unknown / not visible) are
 * import-time labels, not categories a person should be able to choose, so they are excluded while
 * `classById` still resolves them for any legacy row that stored one.
 */
export function ClassPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  const [q, setQ] = useState('');

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return GARMENT_CLASSES.filter((c) => !query || prettyName(c.name).toLowerCase().includes(query));
  }, [q]);

  // The search is for this visit only: the next one starts from the full list.
  function close() {
    setOpen(false);
    setQ('');
  }

  const current = value != null ? classById(value) : undefined;

  return (
    <>
      {/* Matches the text field metrics so the picker sits in a form as an equal, not a button. */}
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Category: ${current ? prettyName(current.name) : 'not selected'}`}
        style={{
          backgroundColor: t.bgElevated,
          borderWidth: 1,
          borderColor: t.controlBorder,
          borderRadius: radius.md,
          paddingHorizontal: spacing.md,
          paddingVertical: 12,
          minHeight: 50,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
        }}
      >
        <AppText variant="body" color={current ? t.text : t.faint} style={{ flex: 1 }} numberOfLines={1}>
          {current ? prettyName(current.name) : 'Select a category'}
        </AppText>
        <Ionicons name="chevron-down" size={16} color={t.faint} />
      </Pressable>

      <Modal visible={open} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={close}>
        <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: spacing.lg, gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <AppText variant="title" header style={{ flex: 1 }}>Category</AppText>
            <Pressable
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={12}
              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: -spacing.sm }}
            >
              <Ionicons name="close" size={22} color={t.muted} />
            </Pressable>
          </View>
          <Rule />
          <TextField value={q} onChangeText={setQ} placeholder="Search categories" label="Search categories" />
          <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: spacing.xxl }}>
            {filtered.length === 0 ? <AppText variant="body" color={t.muted}>No category matches.</AppText> : null}
            {MACRO_CATEGORIES.map((m) => {
              const classes = filtered.filter((c) => c.macro_category_id === m.id);
              if (classes.length === 0) return null;
              return (
                <View key={m.id} style={{ marginBottom: spacing.lg }}>
                  <AppText variant="eyebrow" color={t.muted} header>{prettyName(m.name)}</AppText>
                  <Rule style={{ marginTop: spacing.sm }} />
                  {classes.map((c) => (
                    <View key={c.id}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ selected: value === c.id }}
                        onPress={() => {
                          onChange(c.id);
                          close();
                        }}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: spacing.md,
                          paddingVertical: spacing.md + 2,
                          minHeight: 46,
                        }}
                      >
                        <AppText variant="body" color={value === c.id ? t.accent : t.text} style={{ flex: 1 }}>
                          {prettyName(c.name)}
                        </AppText>
                        {value === c.id ? <Ionicons name="checkmark" size={18} color={t.accent} /> : null}
                      </Pressable>
                      <Rule />
                    </View>
                  ))}
                </View>
              );
            })}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
