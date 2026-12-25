import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform, Share, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DatabaseProvider } from '../src/providers/DatabaseProvider';
import { UndoProvider } from '../src/components/Undo';
import { AppText, Button, useReducedMotion } from '../src/components/ui';
import { errorReport } from '../src/features/about/report';
import { clearLeftovers } from '../src/features/backup/device';
import { serif, spacing, useTheme } from '../src/theme';
import Constants from 'expo-constants';
import { useFonts } from 'expo-font';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';

// Once per app start, before any backup can be running.
clearLeftovers();

/** Shown instead of a blank or red screen when a screen crashes. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, padding: spacing.xl, justifyContent: 'center', gap: spacing.lg }}>
      <AppText variant="title">Something went wrong</AppText>
      <AppText variant="body" color={t.muted}>Your wardrobe is stored on this device and has not been deleted.</AppText>
      <AppText variant="caption" color={t.muted}>{error.message}</AppText>
      <Button title="Try again" onPress={() => void retry()} />
      <Button
        title="Share error details"
        variant="ghost"
        onPress={() => {
          const message = errorReport(error, Constants.expoConfig?.version ?? '', `${Platform.OS} ${Platform.Version}`);
          void Share.share({ message }).catch(() => {}); // sharing refused: nothing more to offer
        }}
      />
    </View>
  );
}

/** Also around each screen on its own, so one that crashes leaves the header and tabs working. */
export const unstable_settings = { screenErrorBoundary: ErrorBoundary };

function ThemedStack() {
  const t = useTheme();
  const calm = useReducedMotion();
  const move = (animation: 'ios_from_right' | 'slide_from_bottom' | 'fade') => (calm ? ('none' as const) : animation);
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerShadowVisible: false,
        headerTitleStyle: { color: t.text, fontFamily: serif, fontSize: 20 },
        headerTintColor: t.accent,
        contentStyle: { backgroundColor: t.bg },
        animation: move('ios_from_right'), // parallax push, smoother than Android's default
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="ingest/index" options={{ title: 'Add photos', presentation: 'modal', animation: move('slide_from_bottom') }} />
      <Stack.Screen name="ingest/camera" options={{ headerShown: false, presentation: 'fullScreenModal', animation: move('fade') }} />
      <Stack.Screen name="ingest/queue" options={{ title: 'Finish adding' }} />
      <Stack.Screen name="ingest/history" options={{ title: 'Imported photos' }} />
      <Stack.Screen name="ingest/photo/[id]" options={{ title: 'Imported photo' }} />
      <Stack.Screen name="garment/new" options={{ title: 'New garment', presentation: 'modal', animation: move('slide_from_bottom') }} />
      <Stack.Screen name="garment/[id]" options={{ title: 'Garment' }} />
      <Stack.Screen name="outfit/new" options={{ title: 'New outfit', presentation: 'modal', animation: move('slide_from_bottom') }} />
      <Stack.Screen name="outfit/[id]" options={{ title: 'Outfit' }} />
      <Stack.Screen name="insights" options={{ title: 'Insights' }} />
      <Stack.Screen name="search" options={{ title: 'Search' }} />
      <Stack.Screen name="history" options={{ title: 'Wear history' }} />
      <Stack.Screen name="shuffle" options={{ title: 'Suggest' }} />
      <Stack.Screen name="laundry" options={{ title: 'Laundry' }} />
      <Stack.Screen name="wishlist" options={{ title: 'Wishlist' }} />
      <Stack.Screen name="declutter" options={{ title: 'Declutter' }} />
      <Stack.Screen name="studio" options={{ title: '3D try-on' }} />
      <Stack.Screen name="packing/index" options={{ title: 'Packing' }} />
      <Stack.Screen name="packing/new" options={{ title: 'New packing list', presentation: 'modal', animation: move('slide_from_bottom') }} />
      <Stack.Screen name="packing/[id]" options={{ title: 'Packing list' }} />
      <Stack.Screen name="about" options={{ title: 'Privacy and licences' }} />
    </Stack>
  );
}

export default function RootLayout() {
  // A failed font load only costs the typeface, so the app never waits on it.
  useFonts({ Fraunces_600SemiBold });
  const t = useTheme();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: t.bg }}>
     {/* A phone layout stretched across a tablet or browser window reads badly: keep it one column. */}
     <View style={{ flex: 1, width: '100%', maxWidth: 600, alignSelf: 'center' }}>
      <SafeAreaProvider>
        <DatabaseProvider>
          <UndoProvider>
            <StatusBar style="auto" />
            <ThemedStack />
          </UndoProvider>
        </DatabaseProvider>
      </SafeAreaProvider>
     </View>
    </GestureHandlerRootView>
  );
}
