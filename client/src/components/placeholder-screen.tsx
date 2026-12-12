// ─── placeholder-screen.tsx ───
// A stand-in for a screen that hasn't been ported yet.
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { usePalette } from '@/theme/palette';

type PlaceholderScreenProps = {
  title: string;
  detail?: string;
};

// A centred panel naming the screen and, optionally, one line about it.
export function PlaceholderScreen({ title, detail }: PlaceholderScreenProps) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <Text style={[styles.title, { color: palette.accent }]}>{title}</Text>
        {detail ? <Text style={[styles.detail, { color: palette.textDim }]}>{detail}</Text> : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  panel: { width: '100%', maxWidth: 480, padding: 24, borderWidth: 1, borderRadius: 6, gap: 8 },
  title: { fontSize: 24, fontWeight: '700' },
  detail: { fontSize: 15 },
});
