// ─── _layout.tsx ───
// The root navigator: one stack, headers drawn by each screen. It also boots the
// device save and the account listener, and hosts the cloud conflict modal.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { CloudConflictModal } from '@/components/cloud-conflict-modal';
import { flushPendingSave, startAccountSync } from '@/state/account-sync';
import { loadSpellbookPrefs } from '@/state/spellbook-edits';
import { usePalette } from '@/theme/palette';

// Wraps every route in the stack, on the palette's ground colour.
export default function RootLayout() {
  const palette = usePalette();

  // In an effect, so it runs only on the client, never in the web build's static render.
  useEffect(() => {
    void loadSpellbookPrefs();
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

  // A phone may kill a backgrounded app without warning, so a debounced save is written at once.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next !== 'active') flushPendingSave();
    });
    return () => subscription.remove();
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.bg } }}>
        <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
        <Stack.Screen name="character-setup" options={{ presentation: 'modal' }} />
      </Stack>
      <CloudConflictModal />
    </>
  );
}
