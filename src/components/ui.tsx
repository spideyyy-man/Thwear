import React from 'react';
import {
  ActivityIndicator,
  Animated,
  type DimensionValue,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  View,
  ViewStyle,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useScrollToTop } from 'expo-router';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { formatDateInput } from '../features/garments/money';
import { PressableScale, useReducedMotion, Orbit } from './motion';
import { numeric, radius, spacing, type as typ, useTheme } from '../theme';

export { useReducedMotion };

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

export function Screen({
  children,
  padded = true,
  scroll = padded,
  footer,
}: {
  children: React.ReactNode;
  /** On unless the screen brings its own list, so large text never pushes a button out of reach. */
  scroll?: boolean;
  padded?: boolean;
  /** Actions pinned under a scrolling screen, so they never need scrolling to. */
  footer?: React.ReactNode;
}) {
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  // KeyboardAvoidingView measures from below the navigator header, so it has to be told its height.
  const headerHeight = React.useContext(HeaderHeightContext) ?? 0;
  const scroller = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  useScrollToTop(scroller); // tapping the active tab returns to the top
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
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" keyboardVerticalOffset={headerHeight}>
          <ScrollView
            ref={scroller}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ padding: padded ? spacing.lg : 0, gap: spacing.lg, paddingBottom: spacing.xxl + (footer ? 0 : bottom) }}
          >
            {children}
          </ScrollView>
          {footer ? (
            <View style={{ backgroundColor: t.bg }}>
              <Rule />
              <View style={{ padding: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.md + bottom, gap: spacing.sm }}>
                {footer}
              </View>
            </View>
          ) : null}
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
  header = false,
  fit = false,
}: {
  /** Shrink rather than truncate: for numbers that must be read whole. */
  fit?: boolean;
  children: React.ReactNode;
  variant?: keyof typeof typ;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  /** Marks the text as a heading so a screen reader can jump between sections. */
  header?: boolean;
}) {
  const t = useTheme();
  return (
    <Text
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={fit}
      accessibilityRole={header ? 'header' : undefined}
      style={[typ[variant], { color: color ?? t.text }, style]}
    >
      {children}
    </Text>
  );
}

/** A hairline divider. The editorial system divides with rules rather than boxes. */
export function Rule({ inset = 0, style }: { inset?: number; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[{ height: StyleSheet.hairlineWidth, backgroundColor: t.rule, marginHorizontal: inset }, style]}
    />
  );
}

export function Card({
  children,
  style,
  padded = true,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
}) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.card,
          borderRadius: radius.lg,
          borderWidth: 1,
          borderColor: t.border,
          padding: padded ? spacing.lg : 0,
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
    variant === 'primary' ? t.accent : variant === 'danger' ? t.danger : variant === 'secondary' ? t.accentSoft : 'transparent';
  const fg = variant === 'primary' || variant === 'danger' ? t.onAccent : t.accent;
  return (
    <PressableScale
      onPress={disabled || loading ? undefined : onPress}
      still={disabled || loading}
      dim={0.9}
      style={[
        {
          backgroundColor: bg,
          opacity: disabled ? 0.45 : 1,
          paddingVertical: 14,
          paddingHorizontal: spacing.lg,
          borderRadius: radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: 50,
          flexDirection: 'row',
          gap: spacing.sm,
        },
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <Text style={[typ.label, { color: fg, textAlign: 'center' }]}>{title}</Text>
      )}
    </PressableScale>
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
        borderRadius: radius.sm,
        backgroundColor: t.bgElevated,
        borderWidth: 1,
        borderColor: color,
      }}
    >
      <Text style={[typ.caption, { color, letterSpacing: 0.2 }]}>{label}</Text>
    </View>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.md }}>
      <AppText variant="heading" header style={{ flex: 1 }}>
        {title}
      </AppText>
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
  rule = false,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  /** Draw a hairline under the title block; use on screens that open with dense content. */
  rule?: boolean;
}) {
  const t = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: spacing.xxs }}>
          <AppText variant="title" header>{title}</AppText>
          {subtitle ? (
            <AppText variant="lede" color={t.muted}>
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {action}
      </View>
      {rule ? <Rule style={{ marginTop: spacing.xs }} /> : null}
    </View>
  );
}

/** Compact, fixed-height filter pill. Tinted when selected so a dense row stays calm. */
export function Chip({
  label,
  accessibilityLabel,
  selected = false,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  selected?: boolean;
  onPress?: () => void;
}) {
  const t = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected }}
      hitSlop={2}
      style={{
        minHeight: 44,
        paddingVertical: 6,
        paddingHorizontal: spacing.lg,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: selected ? t.accent : t.controlBorder,
        backgroundColor: selected ? t.accentSoft : t.bgElevated,
        flexDirection: 'row',
        gap: spacing.xs,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {/* The two tints are too close to tell apart without seeing the hue. */}
      {selected ? <Ionicons name="checkmark" size={14} color={t.accent} /> : null}
      <Text style={[typ.label, { flexShrink: 1, color: selected ? t.accent : t.muted }]}>{label}</Text>
    </PressableScale>
  );
}

export function StatTile({ value, label }: { value: string | number; label: string }) {
  const t = useTheme();
  // Three fit across a small phone; larger text wraps to another row instead of splitting words.
  const { fontScale } = useWindowDimensions();
  return (
    <Card style={{ flexGrow: 1, flexBasis: 0, minWidth: 84 * fontScale, paddingVertical: spacing.md, paddingHorizontal: spacing.sm, gap: spacing.xxs }}>
      <AppText variant="display" style={[numeric, { fontSize: 30, lineHeight: 36 }]} numberOfLines={1} fit>
        {value}
      </AppText>
      <AppText variant="caption" color={t.muted} numberOfLines={3}>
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
    <Card style={{ alignItems: 'center', paddingVertical: spacing.xl + spacing.xs, gap: spacing.sm }}>
      {icon ? (
        <Orbit color={t.accent}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={icon} size={28} color={t.accent} />
          </View>
        </Orbit>
      ) : null}
      <AppText variant="heading" header style={{ textAlign: 'center' }}>
        {title}
      </AppText>
      <AppText variant="body" color={t.muted} style={{ textAlign: 'center', maxWidth: 320 }}>
        {message}
      </AppText>
      {action ? <View style={{ marginTop: spacing.sm, alignSelf: 'stretch' }}>{action}</View> : null}
    </Card>
  );
}

/** Names the inputs inside a `Field`, so a screen reader says "Brand" rather than the example text. */
const FieldName = React.createContext<string | undefined>(undefined);

/** A visible label over one control. */
export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: spacing.sm }}>
      <AppText variant="label" color={t.muted}>{label}</AppText>
      <FieldName.Provider value={label}>{children}</FieldName.Provider>
    </View>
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
  keyboardType,
  autoCapitalize,
  maxLength,
  date = false,
  clearable = false,
}: {
  /** Adds a button that empties the field: for searches. */
  clearable?: boolean;
  /** Number pad that inserts the dashes of YYYY-MM-DD. */
  date?: boolean;
  secure?: boolean;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  multiline?: boolean;
  /** Screen-reader name; defaults to the placeholder. */
  label?: string;
  keyboardType?: React.ComponentProps<typeof TextInput>['keyboardType'];
  autoCapitalize?: React.ComponentProps<typeof TextInput>['autoCapitalize'];
  maxLength?: number;
}) {
  const t = useTheme();
  const [focused, setFocused] = React.useState(false);
  const fieldName = React.useContext(FieldName);
  const input = (
    <TextInput
      value={value}
      secureTextEntry={secure}
      keyboardType={date ? 'number-pad' : keyboardType}
      autoCapitalize={secure ? 'none' : autoCapitalize}
      maxLength={maxLength}
      accessibilityLabel={label ?? fieldName ?? placeholder}
      onChangeText={date ? (v) => onChangeText(formatDateInput(v)) : onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder}
      placeholderTextColor={t.faint}
      autoFocus={autoFocus}
      multiline={multiline}
      style={{
        backgroundColor: focused ? t.card : t.bgElevated,
        borderWidth: focused ? 1.5 : 1,
        borderColor: focused ? t.accent : t.controlBorder,
        borderRadius: radius.md,
        color: t.text,
        paddingHorizontal: spacing.md,
        paddingRight: clearable ? 48 : spacing.md,
        paddingVertical: 12,
        fontSize: 16,
        lineHeight: 22,
        minHeight: multiline ? 96 : 50,
        textAlignVertical: multiline ? 'top' : 'center',
      }}
    />
  );
  // The wrapper stays even while empty: adding it on the first keystroke would remount the input.
  if (!clearable) return input;
  return (
    <View>
      {input}
      {value ? <Pressable
        onPress={() => onChangeText('')}
        accessibilityRole="button"
        accessibilityLabel="Clear search"
        style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <Ionicons name="close-circle" size={18} color={t.muted} />
      </Pressable> : null}
    </View>
  );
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
        {
          width,
          borderRadius: r,
          backgroundColor: t.bgElevated,
          borderWidth: 1,
          borderColor: t.border,
          opacity,
        },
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
      {message ? (
        <AppText variant="caption" color={t.muted}>
          {message}
        </AppText>
      ) : null}
    </View>
  );
}

/** One action in a list of them. Put several inside `<Card padded={false}>`, with `last` on the final one. */
export function ActionRow({
  icon,
  title,
  subtitle,
  onPress,
  tone = 'neutral',
  disabled = false,
  last = false,
}: {
  icon: IoniconName;
  title: string;
  subtitle?: string;
  onPress: () => void;
  tone?: 'neutral' | 'danger';
  disabled?: boolean;
  last?: boolean;
}) {
  const t = useTheme();
  return (
    <>
      <PressableScale
        onPress={disabled ? undefined : onPress}
        still={disabled}
        accessibilityRole="button"
        accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
        accessibilityState={{ disabled }}
        style={{
          minHeight: 56,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.sm,
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Ionicons name={icon} size={20} color={tone === 'danger' ? t.danger : t.accent} />
        <View style={{ flex: 1 }}>
          <AppText variant="body" color={tone === 'danger' ? t.danger : t.text}>{title}</AppText>
          {subtitle ? <AppText variant="caption" color={t.muted}>{subtitle}</AppText> : null}
        </View>
        <Ionicons name="chevron-forward" size={16} color={t.faint} />
      </PressableScale>
      {last ? null : <Rule inset={spacing.lg} />}
    </>
  );
}
