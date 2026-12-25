import React from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from './ui';
import { GarmentThumb } from './GarmentThumb';
import { numeric, radius, spacing, useTheme } from '../theme';
import { formatDay, fromDateKey } from '../features/planner/dates';
import type { Plan, Wear } from '../features/planner/repository';

/** What a screen reader says for one day of the planner. */
export function dayLabel(date: string, today: string, wear?: Wear, plan?: Plan): string {
  const state = wear ? `worn ${wear.outfit_name}` : plan ? `planned ${plan.outfit_name}` : 'no plan';
  return `${formatDay(date)}${date === today ? ', today' : ''}, ${state}`;
}

/** A month at a glance: what was worn each day, as a photo or a tick, and a dot where only a plan exists. */
export function MonthGrid({
  days,
  month,
  selected,
  today,
  plans,
  wears,
  photos,
  onSelect,
}: {
  /** Whole weeks, Monday first. */
  days: string[];
  /** Any day of the month shown; the days around it are dimmed. */
  month: string;
  selected: string;
  today: string;
  plans: Plan[];
  wears: Wear[];
  photos: Map<string, string>;
  onSelect: (date: string) => void;
}) {
  const t = useTheme();
  const weeks = Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
  return (
    // Reaches into the page margin so seven columns keep 44dp targets on a 320dp screen.
    <View style={{ marginHorizontal: -spacing.md }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ flexDirection: 'row' }}>
        {days.slice(0, 7).map((d) => (
          <AppText key={d} variant="caption" color={t.muted} numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>
            {fromDateKey(d).toLocaleDateString(undefined, { weekday: 'narrow' })}
          </AppText>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week[0]} style={{ flexDirection: 'row' }}>
          {week.map((d) => {
            const plan = plans.find((x) => x.date === d);
            const wear = wears.find((x) => x.date === d);
            const photo = photos.get(d);
            const color = d === today ? t.accent : d.slice(0, 7) === month.slice(0, 7) ? t.text : t.faint;
            return (
              <Pressable
                key={d}
                onPress={() => onSelect(d)}
                accessibilityRole="button"
                accessibilityState={{ selected: d === selected }}
                accessibilityLabel={dayLabel(d, today, wear, plan)}
                style={{
                  flex: 1, alignItems: 'center', gap: spacing.xxs, minHeight: 60, paddingVertical: spacing.xs,
                  borderRadius: radius.sm, borderWidth: 1, borderColor: d === selected ? t.accent : 'transparent',
                }}
              >
                <AppText variant="caption" color={color} numberOfLines={1} fit style={numeric}>{fromDateKey(d).getDate()}</AppText>
                <View style={{ height: 32, justifyContent: 'center' }}>
                  {wear && photo ? (
                    <GarmentThumb uri={photo} style={{ width: 24, aspectRatio: 3 / 4, borderRadius: radius.sm }} iconSize={14} />
                  ) : wear ? (
                    <Ionicons name="checkmark" size={16} color={color} />
                  ) : plan ? (
                    <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: color }} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
