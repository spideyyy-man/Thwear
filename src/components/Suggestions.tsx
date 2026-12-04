import React from 'react';
import { View } from 'react-native';
import { Chip } from './ui';
import { spacing } from '../theme';

/** Values used before that match what is typed, so one brand does not end up spelled three ways. */
export function Suggestions({ value, options, onPick }: { value: string; options: string[]; onPick: (v: string) => void }) {
  const typed = value.trim().toLowerCase();
  const matches = options.filter((o) => o.toLowerCase() !== typed && o.toLowerCase().includes(typed)).slice(0, 6);
  if (matches.length === 0) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
      {matches.map((m) => (
        <Chip key={m} label={m} onPress={() => onPick(m)} />
      ))}
    </View>
  );
}
