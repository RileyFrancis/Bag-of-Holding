// ─── character-crest.tsx ───
// A character's crest: their emoji, or the first letter of their name, on the
// colour they chose or the accent.
import { StyleSheet, Text, View } from 'react-native';

import { getFirstGrapheme, normalizeCharacterIcon } from '@/core/character.ts';
import { getReadableInkOn, usePalette } from '@/theme/palette';

type CharacterCrestProps = { icon: unknown; name: string; size?: number };

// The crest, `size` points across. Decorative: the name beside it says whose it is.
export function CharacterCrest({ icon, name, size = 44 }: CharacterCrestProps) {
  const palette = usePalette();
  const { emoji, color } = normalizeCharacterIcon(icon);
  const initial = (getFirstGrapheme(String(name ?? '').trim()) || '?').toUpperCase();
  // A chosen colour is data, not a palette colour, so its ink is worked out from it.
  const fill = color || palette.accent;
  const ink = color ? getReadableInkOn(color) : palette.onAccent;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.crest,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: fill, borderColor: palette.border2 },
      ]}
    >
      <Text style={[styles.text, { color: ink, fontSize: size * (emoji ? 0.5 : 0.45) }]}>{emoji || initial}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  crest: { alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  text: { fontWeight: '700' },
});
