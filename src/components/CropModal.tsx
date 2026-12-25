import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppText, Button, Rule, useReducedMotion } from './ui';
import { numeric, radius, spacing, useTheme } from '../theme';
import { NO_TRIM, trimBy, type Trim } from '../features/garments/crop';

const EDGES: (keyof Trim)[] = ['top', 'bottom', 'left', 'right'];

/** Trim a stored photo edge by edge. Buttons instead of drag handles, so it works with a screen reader. */
export function CropModal({
  uri,
  visible,
  onClose,
  onApply,
}: {
  uri: string;
  visible: boolean;
  onClose: () => void;
  onApply: (trim: Trim) => void;
}) {
  const t = useTheme();
  const reducedMotion = useReducedMotion();
  const [trim, setTrim] = useState<Trim>(NO_TRIM);
  const [ratio, setRatio] = useState(1);
  const [area, setArea] = useState({ width: 0, height: 0 });
  // Largest box with the photo's own shape that fits, so the shading lines up with what is cut.
  const width = Math.min(area.width, area.height * ratio);
  const changed = EDGES.some((e) => trim[e] > 0);
  const shade = { position: 'absolute' as const, backgroundColor: t.scrim };
  const pct = (v: number) => `${v}%` as const;

  function close() {
    setTrim(NO_TRIM);
    onClose();
  }

  return (
    <Modal visible={visible} animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, padding: spacing.lg, gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <AppText variant="title" header style={{ flex: 1 }}>Crop photo</AppText>
          <Button title="Cancel" variant="ghost" onPress={close} />
        </View>
        <View
          style={{ flex: 1, minHeight: 120, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}
          onLayout={(e) => setArea(e.nativeEvent.layout)}
        >
          <View style={{ width, height: width / ratio }}>
            <Image
              source={{ uri }}
              style={{ width: '100%', height: '100%' }}
              contentFit="fill"
              onLoad={(e) => setRatio(e.source.width / e.source.height || 1)}
            />
            <View style={[shade, { top: 0, left: 0, right: 0, height: pct(trim.top) }]} />
            <View style={[shade, { bottom: 0, left: 0, right: 0, height: pct(trim.bottom) }]} />
            <View style={[shade, { top: pct(trim.top), bottom: pct(trim.bottom), left: 0, width: pct(trim.left) }]} />
            <View style={[shade, { top: pct(trim.top), bottom: pct(trim.bottom), right: 0, width: pct(trim.right) }]} />
          </View>
        </View>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
          {EDGES.map((edge) => (
            <View key={edge}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm }}>
                <AppText variant="body" style={{ flex: 1 }}>
                  {edge[0]!.toUpperCase() + edge.slice(1)}
                </AppText>
                <AppText variant="label" color={t.muted} style={numeric}>
                  {trim[edge]}%
                </AppText>
                <TrimButton
                  icon="remove"
                  label={`Trim less from the ${edge}`}
                  disabled={trim[edge] === 0}
                  onPress={() => setTrim((v) => trimBy(v, edge, -5))}
                />
                <TrimButton
                  icon="add"
                  label={`Trim more from the ${edge}`}
                  onPress={() => setTrim((v) => trimBy(v, edge, 5))}
                />
              </View>
              <Rule />
            </View>
          ))}
        </ScrollView>
        <Button
          title="Apply crop"
          disabled={!changed}
          onPress={() => {
            onApply(trim);
            close();
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

/** Square stepper control, sized to sit comfortably next to a ruled row. */
function TrimButton({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: 'add' | 'remove';
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={{
        width: 48,
        height: 48,
        borderRadius: radius.sm,
        borderWidth: 1,
        borderColor: t.controlBorder,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <Ionicons name={icon} size={16} color={t.text} />
    </Pressable>
  );
}
