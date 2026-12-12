// ─── _layout.tsx ───
// The root navigator: one stack, headers drawn by each screen.
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { usePalette } from '@/theme/palette';

// Wraps every route in the stack, on the palette's ground colour.
export default function RootLayout() {
  const palette = usePalette();
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.bg } }} />
    </>
  );
}
