import React from 'react';
import { Image, View } from 'react-native';
import { spacing, useTheme } from '../theme';
import { AppText } from './ui';
import { Swing } from './motion';

/** Brand lockup: hanger-shirt mark, wordmark and headline, read as one heading. */
export function Logo() {
  const t = useTheme();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel="thwear. Think and wear" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
      <Swing>
        <Image source={require('../../assets/logo-mark.png')} tintColor={t.accent} style={{ width: 52, height: 52 }} />
      </Swing>
      <View>
        <AppText variant="display">thwear</AppText>
        <AppText variant="eyebrow" color={t.muted}>THINK AND WEAR</AppText>
      </View>
    </View>
  );
}
