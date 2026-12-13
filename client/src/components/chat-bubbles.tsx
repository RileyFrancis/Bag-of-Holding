// ─── chat-bubbles.tsx ───
// What was just said or rolled at the table, popped over the screen for a few
// seconds wherever you are. Your own roll and the backlog never bubble (see
// core/chat.ts). Drawn once at the app's root.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ChatBubble } from '@/core/chat.ts';
import { getRollModeShortLabel } from '@/core/dice.ts';
import { useAppStore } from '@/state/app-store';
import { dismissChatBubble } from '@/state/table-talk';
import { usePalette } from '@/theme/palette';

const BUBBLES_SHOWN = 3; // newest kept on screen; older ones wait out their time unseen

function getBubbleLine(bubble: ChatBubble): string {
  if ('text' in bubble) return bubble.text;
  const mode = bubble.mode !== 'normal' ? ` (${getRollModeShortLabel(bubble.mode)})` : '';
  return `rolled ${bubble.total} · ${bubble.label}${mode}`;
}

// The newest lines from the table, tap one to put it away.
export function ChatBubbles() {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const bubbles = useAppStore(state => state.chatBubbles).slice(-BUBBLES_SHOWN);
  if (!bubbles.length) return null;
  return (
    <View style={[styles.host, { bottom: insets.bottom + 12 }]} pointerEvents="box-none">
      {bubbles.map(({ id, bubble }) => {
        const isRoll = !('text' in bubble);
        const accent =
          isRoll && bubble.crit === 'crit'
            ? palette.accent
            : isRoll && bubble.crit === 'fumble'
              ? palette.danger
              : palette.border2;
        return (
          <Pressable
            key={id}
            accessibilityRole="alert"
            accessibilityHint="Dismisses the message"
            onPress={() => dismissChatBubble(id)}
            style={[styles.bubble, { backgroundColor: palette.panel, borderColor: accent }]}
          >
            <Text style={[styles.name, { color: palette.accent }]}>{bubble.name}</Text>
            <Text style={{ color: palette.text }} numberOfLines={3}>
              {getBubbleLine(bubble)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 12, right: 12, alignItems: 'flex-end', gap: 6 },
  bubble: {
    maxWidth: 340,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  name: { fontSize: 12, fontWeight: '700' },
});
