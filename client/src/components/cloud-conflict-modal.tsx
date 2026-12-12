// ─── cloud-conflict-modal.tsx ───
// On sign-in with a different save on this device and in the account: one of the two
// is about to be replaced, so the user picks which. It can't be dismissed any other
// way; nothing may settle it on their behalf.
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { resolveCloudConflict } from '@/state/account-sync';
import { useAppStore } from '@/state/app-store';
import { usePalette } from '@/theme/palette';

type ChoiceProps = { title: string; summary: string; onPress: () => void };

function ConflictChoice({ title, summary, onPress }: ChoiceProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}: ${summary}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        { backgroundColor: palette.surface, borderColor: palette.border2 },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.choiceTitle, { color: palette.accent }]}>{title}</Text>
      <Text style={[styles.summary, { color: palette.text }]}>{summary}</Text>
    </Pressable>
  );
}

// Shown whenever the store holds an open cloud conflict; mounted once, in the root layout.
export function CloudConflictModal() {
  const palette = usePalette();
  const conflict = useAppStore(state => state.cloudConflict);
  return (
    // Android's back button must not close it: that would leave the choice unmade and sync stalled.
    <Modal visible={conflict !== null} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={[styles.backdrop, { backgroundColor: palette.scrim }]}>
        <View style={[styles.box, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            Two Inventories
          </Text>
          <Text style={[styles.note, { color: palette.textDim }]}>
            This device and your account each hold an inventory, and they differ. Choose which one to keep; the other is
            replaced.
          </Text>
          {conflict ? (
            <View style={styles.choices}>
              <ConflictChoice
                title="Keep this device’s"
                summary={conflict.localSummary}
                onPress={() => resolveCloudConflict('device')}
              />
              <ConflictChoice
                title="Use the account’s"
                summary={conflict.remoteSummary}
                onPress={() => resolveCloudConflict('account')}
              />
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  box: { width: '100%', maxWidth: 520, padding: 24, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  note: { fontSize: 14, lineHeight: 20 },
  choices: { gap: 10 },
  choice: { borderWidth: 1, borderRadius: 6, padding: 14, gap: 4 },
  choiceTitle: { fontSize: 16, fontWeight: '700' },
  summary: { fontSize: 14, lineHeight: 20 },
  pressed: { opacity: 0.7 },
});
