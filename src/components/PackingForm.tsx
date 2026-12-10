import React from 'react';
import { View } from 'react-native';
import { AppText, Card, TextField } from './ui';
import { spacing, useTheme } from '../theme';
import { PACKING_NAME_MAX, PACKING_NOTE_MAX } from '../features/packing/validation';
import type { PackingListFields } from '../features/packing/validation';

/** Text, not columns: a half-typed date stays on screen instead of being rejected as you type. */
export interface PackingFormState {
  name: string;
  /** 'YYYY-MM-DD' or '' when unset. */
  start_date: string;
  /** 'YYYY-MM-DD' or '' when unset. */
  end_date: string;
  note: string;
}

export const emptyPackingForm = (): PackingFormState => ({ name: '', start_date: '', end_date: '', note: '' });

export function packingFormFrom(list: PackingListFields): PackingFormState {
  return {
    name: list.name,
    start_date: list.start_date ?? '',
    end_date: list.end_date ?? '',
    note: list.note ?? '',
  };
}

/** The name, trip dates and note of a packing list, shared by the create and edit screens. */
export function PackingForm({
  value,
  onChange,
  errors,
}: {
  value: PackingFormState;
  onChange: (next: PackingFormState) => void;
  errors?: string[];
}) {
  const t = useTheme();
  const set = (patch: Partial<PackingFormState>) => onChange({ ...value, ...patch });
  return (
    <Card style={{ gap: spacing.lg }}>
      <View style={{ gap: spacing.sm }}>
        <AppText variant="label" color={t.muted}>Name</AppText>
        <TextField
          label="List name"
          value={value.name}
          onChangeText={(name) => set({ name })}
          placeholder="Lisbon, September"
          maxLength={PACKING_NAME_MAX}
        />
      </View>

      <View style={{ gap: spacing.sm }}>
        <AppText variant="label" color={t.muted}>Trip dates</AppText>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1, gap: spacing.xs }}>
            <TextField
              label="First day"
              value={value.start_date}
              onChangeText={(start_date) => set({ start_date })}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
            />
          </View>
          <View style={{ flex: 1, gap: spacing.xs }}>
            <TextField
              label="Last day"
              value={value.end_date}
              onChangeText={(end_date) => set({ end_date })}
              placeholder="YYYY-MM-DD"
              keyboardType="numbers-and-punctuation"
            />
          </View>
        </View>
        <AppText variant="caption" color={t.muted}>Leave both empty for a list without dates.</AppText>
      </View>

      <View style={{ gap: spacing.sm }}>
        <AppText variant="label" color={t.muted}>Note</AppText>
        <TextField
          label="List note"
          value={value.note}
          onChangeText={(note) => set({ note })}
          placeholder="Optional: weather, events, a reminder"
          multiline
          maxLength={PACKING_NOTE_MAX}
        />
      </View>

      {errors && errors.length > 0 ? (
        <View style={{ gap: spacing.xxs }} accessibilityRole="alert">
          {errors.map((e) => (
            <AppText key={e} variant="caption" color={t.danger}>{e}</AppText>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
