import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { ColorValue } from 'react-native';
import { useTheme } from '../../src/theme';

type IconName = keyof typeof Ionicons.glyphMap;

// RN 0.88 strict types widen the tab icon `color` to ColorValue (string | null | OpaqueColorValue).
function tabIcon(name: IconName) {
  return ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons name={name} size={size} color={color as string} />
  );
}

export default function TabsLayout() {
  const t = useTheme();
  return (
    <Tabs
      screenOptions={{
        // Each tab screen renders its own in-body <ScreenHeader>, so the native navigator header
        // would only repeat the title and add a redundant bar. Hide it for a consistent, editorial
        // header treatment and to reclaim vertical space.
        headerShown: false,
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.muted,
        tabBarStyle: { backgroundColor: t.bgElevated, borderTopColor: t.border },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: tabIcon('home-outline') }} />
      <Tabs.Screen name="closet" options={{ title: 'Closet', tabBarIcon: tabIcon('shirt-outline') }} />
      <Tabs.Screen name="create" options={{ title: 'Create', tabBarIcon: tabIcon('add-circle-outline') }} />
      <Tabs.Screen name="plan" options={{ title: 'Plan', tabBarIcon: tabIcon('calendar-outline') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
