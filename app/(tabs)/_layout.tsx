import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Text, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, type as typ } from '../../src/theme';
import { ClosetFlight, ClosetTabIcon, useReducedMotion } from '../../src/components/motion';

type IconName = keyof typeof Ionicons.glyphMap;

// RN 0.88 strict types widen the tab icon `color` to ColorValue (string | null | OpaqueColorValue).
function tabIcon(name: IconName) {
  return ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={name} size={size} color={color as string} />
  );
}

const closetIcon = ({ color, size }: { color: ColorValue; size: number }) => <ClosetTabIcon color={color as string} size={size} />;

const ICON_SIZE = 21;

export default function TabsLayout() {
  const t = useTheme();
  const { bottom } = useSafeAreaInsets();
  const calm = useReducedMotion();

  // A printed masthead rather than an app bar: small, tracked labels and a thin accent rule that
  // only exists under the tab you are on.
  const label = ({ color, focused, children }: { color: string; focused: boolean; children: string }) => (
    <View style={{ alignItems: 'center', gap: 3 }}>
      <Text
        numberOfLines={1}
        // The bar has a fixed height: let the label grow a little, not until it is clipped.
        maxFontSizeMultiplier={1.3}
        style={[
          typ.caption,
          { color, fontSize: 11, lineHeight: 14, letterSpacing: 0.7, fontWeight: focused ? '700' : '600' },
        ]}
      >
        {children.toUpperCase()}
      </Text>
      <View style={{ height: 2, width: 18, borderRadius: 1, backgroundColor: focused ? t.accent : 'transparent' }} />
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{
          animation: calm ? 'none' : 'fade',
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
          tabBarIconStyle: { height: ICON_SIZE + 2 },
          tabBarLabel: label as never,
          // The custom label owns its own type scale, so the preset style only needs to clear space.
          tabBarLabelPosition: 'below-icon',
          tabBarItemStyle: { paddingVertical: 0 },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }} />
        <Tabs.Screen name="closet" options={{ title: 'Closet', tabBarIcon: closetIcon }} />
        <Tabs.Screen name="create" options={{ title: 'Outfits', tabBarIcon: tabIcon('albums-outline') }} />
        <Tabs.Screen name="plan" options={{ title: 'Plan', tabBarIcon: tabIcon('calendar-outline') }} />
        <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('person-outline') }} />
      </Tabs>
      {/* Closet is the second of five tabs; its icon sits about 44 above the bottom inset. */}
      <ClosetFlight xRatio={1.5 / 5} fromBottom={bottom + 44} />
    </View>
  );
}
