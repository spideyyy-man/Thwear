import React from 'react';
import { AppText, Card, Screen, SectionHeader } from '../src/components/ui';
import { LICENCES, PRIVACY, PRIVACY_INTRO } from '../src/features/about/content';
import { spacing, useTheme } from '../src/theme';

export default function AboutScreen() {
  const t = useTheme();
  return (
    <Screen scroll>
      <AppText variant="lede" color={t.muted}>{PRIVACY_INTRO}</AppText>
      <Card style={{ gap: spacing.lg }}>
        {PRIVACY.map((p) => (
          <React.Fragment key={p.title}>
            <SectionHeader title={p.title} />
            <AppText variant="body" color={t.muted}>{p.body}</AppText>
          </React.Fragment>
        ))}
      </Card>
      <SectionHeader title="Open source licences" />
      <AppText variant="body" color={t.muted}>thwear is built with the work of others, used under these licences.</AppText>
      {LICENCES.map((l) => (
        <Card key={l.names[0]} style={{ gap: spacing.sm }}>
          <AppText variant="label" header>{l.names.join(', ')}</AppText>
          <AppText variant="caption" color={t.muted}>{l.text}</AppText>
        </Card>
      ))}
    </Screen>
  );
}
