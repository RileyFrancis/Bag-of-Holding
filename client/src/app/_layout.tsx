// ─── _layout.tsx ───
// The root navigator: one stack, headers drawn by each screen. It also boots the
// device save and the account listener, and hosts the cloud conflict modal.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { CloudConflictModal } from '@/components/cloud-conflict-modal';
import { startAccountSync } from '@/state/account-sync';
import { usePalette } from '@/theme/palette';

// Wraps every route in the stack, on the palette's ground colour.
export default function RootLayout() {
  const palette = usePalette();

  // In an effect, so it runs only on the client, never in the web build's static render.
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let isUnmounted = false;
    void startAccountSync().then(stop => {
      if (isUnmounted) stop();
      else unsubscribe = stop;
    });
    return () => {
      isUnmounted = true;
      unsubscribe?.();
    };
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.bg } }}>
        <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
      </Stack>
      <CloudConflictModal />
    </>
  );
}
