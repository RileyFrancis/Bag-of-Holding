// ─── table-talk.ts ───
// What is said at the table: the chat log, the bubbles a new line pops, rolling
// dice and posting a cast. A roll and a cast are chat messages (`kind: 'roll'` /
// `'cast'`); with no campaign they stay on this device. Ported from the root
// chat.js and dice.js.
import { getAccountDisplayName } from '@/core/account.ts';
import { buildCastMessage, CHAT_MAX_LEN, getBubbleDuration, getNewChatBubbles, readChatMessages } from '@/core/chat.ts';
import {
  buildRollPayload,
  formatRollSentence,
  performRoll,
  ROLL_HISTORY_LIMIT,
  type Roll,
  type RollMode,
  type RollSpec,
} from '@/core/dice.ts';
import { getFirebase } from '@/firebase/firebase-app';
import { getServerTimestamp, pushToPath } from '@/firebase/party-database';

import { useAppStore, type AppStore } from './app-store';

// The chat ids already seen; null until the campaign's first snapshot, whose backlog is not news.
let seenChatIds: Set<string> | null = null;
let nextBubbleId = 1;
const bubbleTimers = new Set<ReturnType<typeof setTimeout>>();

function getState(): AppStore {
  return useAppStore.getState();
}

// Whether this device can post to a campaign's chat right now.
export function canChat(state: AppStore = getState()): boolean {
  return !!getFirebase() && state.party.active && !!state.party.code && !!state.auth.user;
}

// The name chat speaks under: the account's, since chat is between players.
function getAuthorName(state: AppStore): string {
  return getAccountDisplayName(state.auth.user) || state.party.playerName || 'Someone';
}

// ─── RECEIVING ───

// Takes in a chat snapshot: the log, and a bubble for each line that is news.
export function receiveChatMessages(node: unknown): void {
  const state = getState();
  const messages = readChatMessages(node);
  const result = getNewChatBubbles(seenChatIds, messages, state.auth.user?.uid ?? null);
  seenChatIds = result.seenIds;
  const now = Date.now();
  const shown = result.bubbles.map(bubble => ({ id: nextBubbleId++, bubble, until: now + getBubbleDuration(bubble) }));
  useAppStore.setState({ chatMessages: messages, chatBubbles: [...state.chatBubbles, ...shown] });
  shown.forEach(({ id, until }) => {
    const timer = setTimeout(() => {
      bubbleTimers.delete(timer);
      useAppStore.setState(current => ({ chatBubbles: current.chatBubbles.filter(b => b.id !== id) }));
    }, until - now);
    bubbleTimers.add(timer);
  });
}

// Forgets the log and its bubbles, so the next campaign's tail isn't read as news.
export function resetTableTalk(): void {
  seenChatIds = null;
  bubbleTimers.forEach(clearTimeout);
  bubbleTimers.clear();
  useAppStore.setState({ chatMessages: [], chatBubbles: [] });
}

// Takes a bubble down before its time.
export function dismissChatBubble(id: number): void {
  useAppStore.setState(state => ({ chatBubbles: state.chatBubbles.filter(b => b.id !== id) }));
}

// ─── SENDING ───

async function postToChat(state: AppStore, fields: Record<string, unknown>): Promise<void> {
  const firebase = getFirebase();
  if (!firebase || !canChat(state)) return;
  await pushToPath(firebase.db, `parties/${state.party.code}/chat`, {
    uid: state.auth.user?.uid ?? null,
    name: getAuthorName(state),
    ...fields,
    at: getServerTimestamp(),
  });
}

// Says a line in the campaign's chat. Resolves an error to show, or null.
export async function sendChatMessage(text: string): Promise<string | null> {
  const body = text.trim().slice(0, CHAT_MAX_LEN);
  if (!body || !canChat()) return null;
  try {
    await postToChat(getState(), { text: body });
    return null;
  } catch (error) {
    return 'Message not sent: ' + String((error as Error)?.message ?? error);
  }
}

// Rolls dice and shows the result here; at a table it is also said in the chat.
// Rolling needs no campaign and is not gated by a read-only sheet. Returns the roll.
export function rollDice(spec: RollSpec, mode: RollMode = 'normal'): Roll | null {
  const roll = performRoll(spec, mode);
  if (!roll) return null;
  useAppStore.setState(state => ({ rollHistory: [...state.rollHistory, roll].slice(-ROLL_HISTORY_LIMIT) }));
  postToChat(getState(), { kind: 'roll', text: formatRollSentence(roll), roll: buildRollPayload(roll) }).catch(() => {
    // A roll that could not be said is still a roll.
  });
  return roll;
}

// Clears the roll history shown in the corner.
export function clearRollHistory(): void {
  useAppStore.setState({ rollHistory: [] });
}

// Tells the table a spell was cast; `slot` is null for a cantrip.
export function postCastToChat(
  spell: { name: string; school?: string; level: number },
  slot: { level: number; isPact: boolean } | null,
): void {
  const state = getState();
  if (!canChat(state)) return;
  const message = buildCastMessage(spell, String(state.character.name ?? ''), getAuthorName(state), slot);
  postToChat(state, message).catch(() => {
    // The slot is spent either way.
  });
}
