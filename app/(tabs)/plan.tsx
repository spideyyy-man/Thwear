import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText, Card, Screen, ScreenHeader } from '../../src/components/ui';
import { spacing, useTheme } from '../../src/theme';

/**
 * V1 placeholder. A full outfit calendar/scheduler is intentionally deferred (not built here) to avoid
 * speculative complexity. The destination exists and explains what it will become.
 */
export default function PlanScreen() {
  const t = useTheme();
  return (
    <Screen>
      <ScreenHeader title="Plan" />
      <Card style={{ alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl }}>
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: t.bgElevated,
            borderWidth: 1,
            borderColor: t.border,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="calendar-outline" size={28} color={t.accent} />
        </View>
        <AppText variant="heading">Outfit planning is coming</AppText>
        <AppText variant="body" color={t.muted} style={{ textAlign: 'center' }}>
          Scheduling outfits to days and seeing what you’ve worn will arrive in a later version. For V1 this tab is
          an intentional placeholder — no fake calendar.
        </AppText>
      </Card>
    </Screen>
  );
}
