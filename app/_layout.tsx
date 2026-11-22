import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DatabaseProvider } from '../src/providers/DatabaseProvider';
import { useTheme } from '../src/theme';

function ThemedStack() {
  const t = useTheme();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerTitleStyle: { color: t.text },
        headerTintColor: t.accent,
        contentStyle: { backgroundColor: t.bg },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="ingest/index" options={{ title: 'Add photos', presentation: 'modal' }} />
      <Stack.Screen name="ingest/camera" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
      <Stack.Screen name="ingest/history" options={{ title: 'Ingestion history' }} />
      <Stack.Screen name="ingest/photo/[id]" options={{ title: 'Imported photo' }} />
      <Stack.Screen name="garment/new" options={{ title: 'New garment', presentation: 'modal' }} />
      <Stack.Screen name="garment/[id]" options={{ title: 'Garment' }} />
      <Stack.Screen name="outfit/new" options={{ title: 'New outfit', presentation: 'modal' }} />
      <Stack.Screen name="outfit/[id]" options={{ title: 'Outfit' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <DatabaseProvider>
          <StatusBar style="auto" />
          <ThemedStack />
        </DatabaseProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
