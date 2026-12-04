import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { AppText, Button, TextField, useReducedMotion } from './ui';
import { radius, spacing, useTheme } from '../theme';
import { ALL_CLASSES, MACRO_CATEGORIES, classById, prettyName } from '../taxonomy/taxonomy';

/** Select a canonical garment class. Grouped by macro, searchable by its displayed name. */
export function ClassPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  const [q, setQ] = useState('');

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return ALL_CLASSES.filter((c) => !query || prettyName(c.name).toLowerCase().includes(query));
  }, [q]);

  const current = value != null ? classById(value) : undefined;

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`Category: ${current ? prettyName(current.name) : 'not selected'}`}
        style={{
          backgroundColor: t.bgElevated,
          borderWidth: 1,
          borderColor: t.border,
          borderRadius: radius.md,
          padding: spacing.md,
          minHeight: 48,
          justifyContent: 'center',
        }}
      >
        <AppText variant="body" color={current ? t.text : t.muted}>
          {current ? prettyName(current.name) : 'Select a category'}
        </AppText>
      </Pressable>

      <Modal visible={open} animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: t.bg, padding: spacing.lg, gap: spacing.md }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <AppText variant="title">Category</AppText>
            <Button title="Close" variant="ghost" onPress={() => setOpen(false)} />
          </View>
          <TextField value={q} onChangeText={setQ} placeholder="Search categories" autoFocus />
          <ScrollView contentContainerStyle={{ paddingBottom: spacing.xxl }}>
            {MACRO_CATEGORIES.map((m) => {
              const classes = filtered.filter((c) => c.macro_category_id === m.id);
              if (classes.length === 0) return null;
              return (
                <View key={m.id} style={{ marginBottom: spacing.lg }}>
                  <AppText variant="label" color={t.muted} style={{ marginBottom: spacing.sm }}>
                    {prettyName(m.name)}
                  </AppText>
                  <View style={{ gap: spacing.xs }}>
                    {classes.map((c) => (
                      <Pressable
                        key={c.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: value === c.id }}
                        onPress={() => {
                          onChange(c.id);
                          setOpen(false);
                        }}
                        style={{
                          padding: spacing.md,
                          borderRadius: radius.md,
                          backgroundColor: value === c.id ? t.accent : t.bgElevated,
                          borderWidth: 1,
                          borderColor: value === c.id ? t.accent : t.border,
                        }}
                      >
                        <AppText variant="body" color={value === c.id ? t.onAccent : t.text}>
                          {prettyName(c.name)}
                        </AppText>
                      </Pressable>
                    ))}
                  </View>
                </View>
              );
            })}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}
