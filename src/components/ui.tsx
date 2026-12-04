import React from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  type DimensionValue,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleProp,
  Text,
  TextInput,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { radius, spacing, type as typ, useTheme } from '../theme';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export function Screen({
  children,
  scroll = false,
  padded = true,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  padded?: boolean;
}) {
  const t = useTheme();
  const inner = (
    <View style={{ flex: scroll ? 0 : 1, padding: padded ? spacing.lg : 0, gap: spacing.lg }}>
      {children}
    </View>
  );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }} edges={['top']}>
      {scroll ? (
        // Keyboard-aware: inputs stay visible and the save button remains reachable when the keyboard
        // opens (keyboardShouldPersistTaps lets a tap hit a button while the keyboard is up).
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ padding: padded ? spacing.lg : 0, gap: spacing.lg, paddingBottom: spacing.xxl }}
          >
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

export function AppText({
  children,
  variant = 'body',
  color,
  style,
  numberOfLines,
}: {
  children: React.ReactNode;
  variant?: keyof typeof typ;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  const t = useTheme();
  return (
    <Text numberOfLines={numberOfLines} style={[typ[variant], { color: color ?? t.text }, style]}>
      {children}
    </Text>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.card,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: t.border,
          padding: spacing.lg,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  style,
  accessibilityLabel,
}: {
  title: string;
  accessibilityLabel?: string;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const bg =
    variant === 'primary' ? t.accent : variant === 'danger' ? t.danger : variant === 'secondary' ? t.bgElevated : 'transparent';
  const fg = variant === 'primary' || variant === 'danger' ? t.onAccent : t.text;
  const border = variant === 'secondary' || variant === 'ghost' ? t.border : 'transparent';
  return (
    <Pressable
      onPress={disabled || loading ? undefined : onPress}
      style={({ pressed }) => [
        {
          backgroundColor: bg,
          opacity: disabled ? 0.5 : pressed ? 0.9 : 1,
          transform: [{ scale: pressed && !disabled && !loading ? 0.98 : 1 }],
          paddingVertical: 14,
          paddingHorizontal: spacing.lg,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: border,
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 48,
          flexDirection: 'row',
          gap: spacing.sm,
        },
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: disabled || loading }}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[typ.eyebrow, { color: fg, fontSize: 12, textAlign: 'center' }]}>{title}</Text>}
    </Pressable>
  );
}

export function Badge({ label, tone = 'neutral' }: { label: string; tone?: 'neutral' | 'warn' | 'success' | 'danger' }) {
  const t = useTheme();
  const color = tone === 'warn' ? t.warn : tone === 'success' ? t.success : tone === 'danger' ? t.danger : t.muted;
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: spacing.sm,
        paddingVertical: 3,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: color,
      }}
    >
      <Text style={[typ.caption, { color }]}>{label}</Text>
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <AppText variant="heading">{title}</AppText>
      {action}
    </View>
  );
}

/**
 * Standard top-of-screen header. One consistent title treatment across every tab so screens read as
 * one system. Native navigator headers are hidden for the tabs; this is their single heading.
 */
export function ScreenHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
      <View style={{ flex: 1 }}>
        <AppText variant="title">{title}</AppText>
        {subtitle ? (
          <AppText variant="body" color={t.muted} style={{ marginTop: 2 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {action ? <View>{action}</View> : null}
    </View>
  );
}

/** Compact, fixed-height filter pill. Consistent dimensions; clear selected / unselected states. */
export function Chip({
  label,
  selected = false,
  onPress,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      hitSlop={7}
      style={({ pressed }) => ({
        minHeight: 34,
        paddingVertical: 6,
        paddingHorizontal: spacing.lg,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: selected ? t.accent : t.border,
        backgroundColor: selected ? t.accent : t.bgElevated,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Text style={[typ.label, { color: selected ? t.onAccent : t.muted }]}>{label}</Text>
    </Pressable>
  );
}

export function StatTile({ value, label }: { value: string | number; label: string }) {
  const t = useTheme();
  return (
    <Card style={{ flex: 1, padding: spacing.lg }}>
      <AppText variant="display">{value}</AppText>
      <AppText variant="caption" color={t.muted} style={{ marginTop: 2 }}>
        {label}
      </AppText>
    </Card>
  );
}

export function EmptyState({
  title,
  message,
  action,
  icon,
}: {
  title: string;
  message: string;
  action?: React.ReactNode;
  icon?: IoniconName;
}) {
  const t = useTheme();
  return (
    <Card style={{ alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.sm }}>
      {icon ? (
        <View
          style={{
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: t.bgElevated,
            borderWidth: 1,
            borderColor: t.border,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: spacing.xs,
          }}
        >
          <Ionicons name={icon} size={24} color={t.muted} />
        </View>
      ) : null}
      <AppText variant="heading">{title}</AppText>
      <AppText variant="body" color={t.muted} style={{ textAlign: 'center' }}>
        {message}
      </AppText>
      {action ? <View style={{ marginTop: spacing.sm, alignSelf: 'stretch' }}>{action}</View> : null}
    </Card>
  );
}

export function TextField({
  value,
  onChangeText,
  placeholder,
  autoFocus,
  multiline,
  label,
  secure,
}: {
  secure?: boolean;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  multiline?: boolean;
  /** Screen-reader name; defaults to the placeholder. */
  label?: string;
}) {
  const t = useTheme();
  return (
    <TextInput
      value={value}
      secureTextEntry={secure}
      autoCapitalize={secure ? 'none' : undefined}
      accessibilityLabel={label ?? placeholder}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={t.muted}
      autoFocus={autoFocus}
      multiline={multiline}
      style={{
        backgroundColor: t.bgElevated,
        borderWidth: 1,
        borderColor: t.border,
        borderRadius: radius.md,
        color: t.text,
        paddingHorizontal: spacing.md,
        paddingVertical: 12,
        fontSize: 15,
        minHeight: multiline ? 88 : 48,
        textAlignVertical: multiline ? 'top' : 'center',
      }}
    />
  );
}

/** True when the OS "reduce motion" accessibility setting is on, so we can skip looping animations. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((v) => active && setReduced(!!v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => setReduced(!!v));
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);
  return reduced;
}

/** A neutral placeholder block for loading states, with a subtle reduce-motion-aware opacity pulse. */
export function Skeleton({
  width = '100%',
  height,
  radius: r = radius.md,
  style,
}: {
  width?: DimensionValue;
  /** Optional — omit and drive the size from `style` (e.g. an aspectRatio square). */
  height?: DimensionValue;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const anim = React.useRef(new Animated.Value(0)).current;
  React.useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduced, anim]);
  const opacity = reduced ? 0.6 : anim.interpolate({ inputRange: [0, 1], outputRange: [0.4, 0.85] });
  return (
    <Animated.View
      style={[
        { width, borderRadius: r, backgroundColor: t.bgElevated, borderWidth: 1, borderColor: t.border, opacity },
        height != null ? { height } : null,
        style,
      ]}
    />
  );
}

export function LoadingView({ message }: { message?: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: spacing.md }}>
      <ActivityIndicator color={t.accent} size="large" />
      {message ? <AppText variant="caption" color={t.muted}>{message}</AppText> : null}
    </View>
  );
}
