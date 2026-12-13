// ─── chat-view.tsx ───
// The campaign's chat: the log, newest at the bottom, a roll or a cast drawn as a
// card, and the line to type in. Every message renders as plain text, never
// markup. Ported from the root chat.js.
import { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, View } from 'react-native';

import { CHAT_MAX_LEN, formatChatTime, getCastDetailText, isChatRunOn, type ChatMessage } from '@/core/chat.ts';
import { formatRollDetailLine, getRollCritClass, getRollModeLabel } from '@/core/dice.ts';
import { useAppStore } from '@/state/app-store';
import { canChat, sendChatMessage } from '@/state/table-talk';
import { usePalette, type Palette } from '@/theme/palette';
import { showNotice } from '@/ui/confirm';

import { SheetNote, SmallButton } from './sheet-controls';

// The chat tab: the log and the line to type in.
export function ChatView() {
  const palette = usePalette();
  const messages = useAppStore(state => state.chatMessages);
  const ownUid = useAppStore(state => state.auth.user?.uid ?? null);
  const isChatOpen = useAppStore(state => canChat(state));
  const [draft, setDraft] = useState('');
  const [now] = useState(() => new Date());
  // Newest first, for an inverted list that starts at the bottom and stays there.
  const rows = messages.map((message, i) => ({ message, isRunOn: isChatRunOn(messages[i - 1], message) })).reverse();

  const send = async () => {
    const text = draft;
    setDraft('');
    const error = await sendChatMessage(text);
    if (error) {
      setDraft(text);
      showNotice(error);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.ground} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <FlatList
        inverted
        data={rows}
        keyExtractor={row => row.message.id}
        contentContainerStyle={styles.log}
        renderItem={({ item }) => (
          <ChatLine message={item.message} isRunOn={item.isRunOn} isOwn={item.message.uid === ownUid} now={now} />
        )}
        ListEmptyComponent={<SheetNote text="Nothing said yet. Say hello, or roll some dice." />}
      />
      {isChatOpen ? (
        <View style={[styles.composer, { borderTopColor: palette.border, backgroundColor: palette.panel }]}>
          <TextInput
            accessibilityLabel="Message"
            placeholder="Say something…"
            placeholderTextColor={palette.textDim}
            value={draft}
            onChangeText={setDraft}
            maxLength={CHAT_MAX_LEN}
            multiline
            onSubmitEditing={() => void send()}
            submitBehavior="blurAndSubmit"
            style={[styles.input, { backgroundColor: palette.field, borderColor: palette.border, color: palette.text }]}
          />
          <SmallButton label="Send" isPrimary isDisabled={!draft.trim()} onPress={() => void send()} />
        </View>
      ) : (
        <SheetNote text="Chat needs a connection to the campaign." />
      )}
    </KeyboardAvoidingView>
  );
}

type ChatLineProps = { message: ChatMessage; isRunOn: boolean; isOwn: boolean; now: Date };

function ChatLine({ message, isRunOn, isOwn, now }: ChatLineProps) {
  const palette = usePalette();
  return (
    <View style={[styles.line, isRunOn && styles.runOn]}>
      {isRunOn ? null : (
        <View style={styles.lineHead}>
          <Text style={[styles.name, { color: isOwn ? palette.accent : palette.text }]}>{message.name}</Text>
          <Text style={{ color: palette.textDim, fontSize: 11 }}>{formatChatTime(message.at, now)}</Text>
        </View>
      )}
      <ChatBody message={message} palette={palette} />
    </View>
  );
}

function ChatBody({ message, palette }: { message: ChatMessage; palette: Palette }) {
  if (message.roll) {
    const roll = message.roll;
    const crit = getRollCritClass(roll);
    const totalColor = crit === 'crit' ? palette.accent : crit === 'fumble' ? palette.danger : palette.text;
    return (
      <View
        style={[styles.card, { borderColor: palette.border, backgroundColor: palette.surface }]}
        accessible
        accessibilityLabel={`Rolled ${roll.label}: ${roll.total}. ${formatRollDetailLine(roll)}`}
      >
        <Text style={[styles.rollTotal, { color: totalColor }]}>{roll.total}</Text>
        <View style={styles.cardText}>
          <Text style={{ color: palette.text, fontWeight: '600' }}>
            {roll.label}
            {roll.mode !== 'normal' ? ` · ${getRollModeLabel(roll.mode)}` : ''}
          </Text>
          <Text style={{ color: palette.textDim, fontSize: 12 }}>{formatRollDetailLine(roll)}</Text>
        </View>
      </View>
    );
  }
  if (message.cast) {
    const cast = message.cast;
    const schoolColor = palette.schools[cast.school.toLowerCase() as keyof Palette['schools']] ?? palette.accent;
    return (
      <View style={[styles.card, { borderColor: schoolColor, backgroundColor: palette.surface }]} accessible>
        <View style={styles.cardText}>
          <Text style={{ color: palette.text, fontWeight: '700' }}>{`Casts ${cast.spell}`}</Text>
          <Text style={{ color: palette.textDim, fontSize: 12 }}>{getCastDetailText(cast)}</Text>
        </View>
      </View>
    );
  }
  return (
    <Text selectable style={[styles.text, { color: palette.text }]}>
      {message.text}
    </Text>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  log: { padding: 12, gap: 2 },
  line: { gap: 3, marginTop: 10 },
  runOn: { marginTop: 2 },
  lineHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  name: { fontWeight: '700' },
  text: { fontSize: 15, lineHeight: 21 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderRadius: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  cardText: { flexShrink: 1, gap: 2 },
  rollTotal: { fontSize: 24, fontWeight: '800', minWidth: 36, textAlign: 'center' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 8, borderTopWidth: 1 },
  input: {
    flex: 1,
    maxHeight: 120,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
  },
});
