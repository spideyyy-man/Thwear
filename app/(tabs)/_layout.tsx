import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, type as typ } from '../../src/theme';
import { ClosetFlight, ClosetTabIcon, Pop, useReducedMotion } from '../../src/components/motion';

type IconName = 'home' | 'albums' | 'calendar' | 'person';
type IconProps = { color: ColorValue; size: number; focused: boolean };

// RN 0.88 strict types widen the tab icon `color` to ColorValue (string | null | OpaqueColorValue).
function tabIcon(name: IconName) {
  return ({ color, size, focused }: IconProps) => (
    <Ionicons name={focused ? name : `${name}-outline`} size={size} color={color as string} />
  );
}

const closetIcon = ({ color, size, focused }: IconProps) => <ClosetTabIcon color={color as string} size={size} focused={focused} />;

export default function TabsLayout() {
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  const calm = useReducedMotion();

  // A thin accent rule marks the tab you are on, so it does not rest on colour alone.
  const label = ({ color, focused, children }: { color: string; focused: boolean; children: string }) => (
    <View style={{ alignItems: 'center', gap: 3 }}>
      <Text
        numberOfLines={1}
        // The bar has a fixed height: let the label grow a little, not until it is clipped.
        maxFontSizeMultiplier={1.3}
        style={[
          typ.caption,
          { color, fontSize: 12, lineHeight: 16, letterSpacing: 0.1, fontWeight: focused ? '700' : '600' },
        ]}
      >
        {children}
      </Text>
      {focused ? <Pop style={{ height: 3, width: 20, borderRadius: 2, backgroundColor: t.accent }} /> : <View style={{ height: 3 }} />}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          animation: calm ? 'none' : 'shift',
          // Each tab screen renders its own in-body <ScreenHeader>, so the native navigator header
          // would only repeat the title and add a redundant bar. Hide it for a consistent, editorial
          // header treatment and to reclaim vertical space.
          headerShown: false,
          tabBarActiveTintColor: t.accent,
          tabBarInactiveTintColor: t.muted,
          tabBarStyle: {
            backgroundColor: t.bg,
            borderTopColor: t.rule,
            borderTopWidth: 1,
            elevation: 0,
            height: 66 + bottom,
            paddingTop: 8,
            paddingBottom: 4 + bottom,
          },
          tabBarIconStyle: { height: 26 },
          tabBarLabel: label as never,
          // The custom label owns its own type scale, so the preset style only needs to clear space.
          tabBarLabelPosition: 'below-icon',
          tabBarItemStyle: { paddingVertical: 0 },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home') }} />
        <Tabs.Screen name="closet" options={{ title: 'Closet', tabBarIcon: closetIcon }} />
        <Tabs.Screen name="create" options={{ title: 'Outfits', tabBarIcon: tabIcon('albums') }} />
        <Tabs.Screen name="plan" options={{ title: 'Plan', tabBarIcon: tabIcon('calendar') }} />
        <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('person') }} />
      </Tabs>
      {/* Closet is the second of five tabs; its icon sits about 44 above the bottom inset. */}
      <ClosetFlight xRatio={1.5 / 5} fromBottom={bottom + 44} />
    </View>
  );
}
