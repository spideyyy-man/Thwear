/** Shared motion: calm and short. Everything here stands still when the OS asks for reduced motion. */
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useTheme } from '../theme';

// One shared subscription: every list cell reads this, so a listener per cell would add up.
let reduced = false;
const watchers = new Set<() => void>();
function setReduced(value: boolean) {
  reduced = value;
  watchers.forEach((notify) => notify());
}
AccessibilityInfo.isReduceMotionEnabled?.()
  .then((v) => setReduced(!!v))
  .catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => setReduced(!!v));

function watch(notify: () => void) {
  watchers.add(notify);
  return () => void watchers.delete(notify);
}

/** True when the OS "reduce motion" accessibility setting is on. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(watch, () => reduced);
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** A Pressable that dims and shrinks slightly under the finger and settles back with a small bounce. */
export function PressableScale({
  style,
  still = false,
  dim = 0.85,
  ...props
}: Omit<PressableProps, 'style' | 'onPressIn' | 'onPressOut'> & {
  style?: StyleProp<ViewStyle>;
  /** No feedback, for disabled or busy controls. */
  still?: boolean;
  dim?: number;
}) {
  const calm = useReducedMotion();
  const press = useRef(new Animated.Value(0)).current;
  const to = (value: number) => {
    if (calm) press.setValue(value);
    else Animated.spring(press, { toValue: value, speed: 40, bounciness: value ? 0 : 9, useNativeDriver: true }).start();
  };
  const range = (rest: number, down: number) => press.interpolate({ inputRange: [0, 1], outputRange: [rest, down] });
  // The animated values stay attached even when still: removing a native-driven style mid-press can leave it stuck.
  const base = Number(StyleSheet.flatten(style)?.opacity ?? 1);
  return (
    <AnimatedPressable
      {...props}
      onPressIn={() => to(1)}
      onPressOut={() => to(0)}
      style={[style, { opacity: range(base, still ? base : base * dim), transform: [{ scale: range(1, still || calm ? 1 : 0.95) }] }]}
    />
  );
}

const ENTRANCE_MS = 600;
const ENTRANCE_ITEMS = 8;

/**
 * Open only for the first moments after a list has data. Cells mounted later (scrolling, FlatList
 * recycling, filtering) appear at once instead of fading in again.
 */
export function useEntrance(ready: boolean) {
  const open = useRef(true);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => (open.current = false), ENTRANCE_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  return open;
}

/** Fades and lifts its content in, once, when it mounts. */
export function FadeIn({
  children,
  index = 0,
  entrance,
  style,
}: {
  children: React.ReactNode;
  index?: number;
  entrance?: { readonly current: boolean };
  style?: StyleProp<ViewStyle>;
}) {
  const calm = useReducedMotion();
  const [play] = useState(() => !calm && index < ENTRANCE_ITEMS && entrance?.current !== false);
  const shown = useRef(new Animated.Value(play ? 0 : 1)).current;
  useEffect(() => {
    if (!play) return;
    const run = Animated.spring(shown, { toValue: 1, delay: index * 55, speed: 12, bounciness: 6, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [play, shown, index]);
  if (!play) return <View style={style}>{children}</View>;
  const translateY = shown.interpolate({ inputRange: [0, 1], outputRange: [22, 0] });
  const scale = shown.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] });
  return <Animated.View style={[style, { opacity: shown, transform: [{ translateY }, { scale }] }]}>{children}</Animated.View>;
}

const STEPS = Array.from({ length: 11 }, (_, i) => i / 10);

/** 0→1 twice while motion is allowed, then rests: motion that never ends distracts and costs battery. */
function useTwice(duration: number) {
  const calm = useReducedMotion();
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (calm) return;
    const run = Animated.loop(Animated.timing(value, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true }), { iterations: 2 });
    run.start();
    return () => {
      run.stop();
      value.setValue(0);
    };
  }, [calm, value, duration]);
  return value;
}

/** A bar that grows to its share (0 to 1) of the track around it. */
export function Grow({ to, color }: { to: number; color: string }) {
  const calm = useReducedMotion();
  const share = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (calm) return share.setValue(to);
    const run = Animated.timing(share, { toValue: to, duration: 450, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [calm, to, share]);
  return <Animated.View style={{ height: '100%', backgroundColor: color, transformOrigin: 'left', transform: [{ scaleX: share }] }} />;
}

/** Decoration behind an empty state's icon: it bobs while two rings spread out from it. */
export function Orbit({ children, color }: { children: React.ReactNode; color: string }) {
  const pulse = useTwice(2400);
  const ring = (from: number, to: number) => ({
    position: 'absolute' as const,
    width: 72,
    height: 72,
    borderRadius: 36,
    borderWidth: 1.5,
    borderColor: color,
    opacity: pulse.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.45, 0] }),
    transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [from, to] }) }],
  });
  return (
    <View style={{ width: 120, height: 104, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={ring(0.9, 1.6)} />
      <Animated.View style={ring(0.8, 1.25)} />
      <Animated.View style={{ transform: [{ translateY: pulse.interpolate({ inputRange: STEPS, outputRange: STEPS.map((s) => 3 - 4 * (1 - Math.cos(2 * Math.PI * s))) }) }] }}>{children}</Animated.View>
    </View>
  );
}

/** Swings its content from the top, like a hanger just hung up, then comes to rest. */
export function Swing({ children }: { children: React.ReactNode }) {
  const calm = useReducedMotion();
  const angle = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (calm) return;
    angle.setValue(1);
    const run = Animated.spring(angle, { toValue: 0, friction: 2.2, tension: 45, useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [calm, angle]);
  const rotate = angle.interpolate({ inputRange: [-1, 1], outputRange: ['-16deg', '16deg'] });
  return <Animated.View style={{ transformOrigin: 'top', transform: [{ rotate }] }}>{children}</Animated.View>;
}

/** Springs in when it mounts: the tab marker and the Undo bar. */
export function Pop({ children, from = 0.4, style }: { children?: React.ReactNode; from?: number; style?: StyleProp<ViewStyle> }) {
  const calm = useReducedMotion();
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.spring(shown, { toValue: 1, speed: 16, bounciness: 10, useNativeDriver: true });
    if (calm) shown.setValue(1);
    else run.start();
    return () => run.stop();
  }, [calm, shown]);
  return (
    <Animated.View style={[style, { opacity: shown, transform: [{ scale: shown.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) }] }]}>
      {children}
    </Animated.View>
  );
}

const MAX_FLIGHTS = 3;
let waiting = 0;

/**
 * Queue the shirt-flies-into-Closet animation after a successful add. It plays when the tabs are next
 * on screen, because every add happens on a screen that covers the tab bar.
 */
export function flyToCloset(count = 1) {
  waiting = Math.min(MAX_FLIGHTS, waiting + count);
}

export function takeFlights(): number {
  const count = waiting;
  waiting = 0;
  return count;
}

const closetBounce = new Animated.Value(1);

export function ClosetTabIcon({ color, size, focused }: { color: string; size: number; focused: boolean }) {
  return (
    <Animated.View style={{ transform: [{ scale: closetBounce }] }}>
      <Ionicons name={focused ? 'shirt' : 'shirt-outline'} size={size} color={color} />
    </Animated.View>
  );
}

const ICON = 28;
/** Points on a quadratic curve from `a` to `b`, pulled towards `c`. */
const curve = (a: number, c: number, b: number) => STEPS.map((s) => (1 - s) ** 2 * a + 2 * (1 - s) * s * c + s ** 2 * b);

/** Touch-transparent layer over the tabs that arcs shirt icons down to the Closet tab. */
export function ClosetFlight({ xRatio, fromBottom }: { xRatio: number; fromBottom: number }) {
  const t = useTheme();
  const calm = useReducedMotion();
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [count, setCount] = useState(0);
  const flights = useRef(Array.from({ length: MAX_FLIGHTS }, () => new Animated.Value(0))).current;

  useFocusEffect(
    useCallback(() => {
      const next = takeFlights();
      if (!next || calm) return;
      flights.forEach((f) => f.setValue(0));
      setCount(next);
      const run = Animated.sequence([
        Animated.delay(350), // let the covering screen finish closing
        Animated.stagger(
          110,
          flights.slice(0, next).map((f) => Animated.timing(f, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: true })),
        ),
        Animated.timing(closetBounce, { toValue: 1.25, duration: 110, useNativeDriver: true }),
        Animated.spring(closetBounce, { toValue: 1, friction: 4, useNativeDriver: true }),
      ]);
      run.start(({ finished }) => finished && setCount(0));
      return () => {
        run.stop();
        closetBounce.setValue(1);
        setCount(0);
      };
    }, [calm, flights]),
  );

  // Starts around where the save and done buttons were, rises a little, then drops into the tab.
  const from = { x: box.width * 0.5, y: box.height * 0.65 };
  const to = { x: box.width * xRatio, y: box.height - fromBottom };
  return (
    <View
      onLayout={(e) => setBox(e.nativeEvent.layout)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, pointerEvents: 'none' }}
    >
      {flights.slice(0, count).map((f, i) => (
        <Animated.View
          key={i}
          style={{
            position: 'absolute',
            left: -ICON / 2,
            top: -ICON / 2,
            opacity: f.interpolate({ inputRange: [0, 0.1, 0.85, 1], outputRange: [0, 1, 1, 0] }),
            transform: [
              { translateX: f.interpolate({ inputRange: STEPS, outputRange: curve(from.x, from.x, to.x) }) },
              { translateY: f.interpolate({ inputRange: STEPS, outputRange: curve(from.y, from.y - 180, to.y) }) },
              { scale: f.interpolate({ inputRange: [0, 1], outputRange: [1.2, 0.7] }) },
            ],
          }}
        >
          <Ionicons name="shirt" size={ICON} color={t.accent} />
        </Animated.View>
      ))}
    </View>
  );
}
