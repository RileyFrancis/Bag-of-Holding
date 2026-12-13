// ─── chat.ts ───
// The table's conversation, ported from the root chat.js and the bubble feed in
// dice.js. Messages live at `parties/<code>/chat/<pushId>` ({ uid, name, text, at },
// plus `kind` and `roll` or `cast`); nothing is saved. Another player's text is
// only ever drawn as plain text, never parsed as markup.
import { buildRollFromMessage, getRollCritClass, type CritClass, type Roll, type RollMode } from './dice.ts';
import { getCastLevelText } from './spell-slots.ts';
import { asRecord } from './untyped.ts';

export const CHAT_HISTORY_LIMIT = 200; // messages subscribed: only the tail of an old campaign loads
export const CHAT_MAX_LEN = 2000; // characters per message
const RUN_ON_MS = 300000; // one speaker's lines within this show the name once
const BUBBLE_MIN_MS = 3000;
const BUBBLE_MAX_MS = 8000;
const BUBBLE_MS_PER_CHAR = 60;
const BUBBLE_MAX_CHARS = 120; // a longer line is cut short in its bubble

export type CastPayload = {
  spell: string;
  school: string;
  character: string;
  level: number;
  baseLevel: number;
  pact: boolean;
};

export type ChatMessage = {
  id: string;
  uid: string | null;
  name: string;
  text: string;
  at: number;
  kind: 'text' | 'roll' | 'cast';
  roll: Roll | null;
  cast: CastPayload | null;
};

// ─── READING ───

function readCast(raw: unknown): CastPayload {
  const fields = asRecord(raw);
  const level = Number(fields.level) || 0;
  return {
    spell: String(fields.spell ?? 'a spell'),
    school: String(fields.school ?? ''),
    character: String(fields.character ?? '').trim(),
    level,
    baseLevel: Number(fields.baseLevel) || level,
    pact: !!fields.pact,
  };
}

// The chat node's messages, oldest first. Push ids sort into time order, so they are
// sorted by id rather than trusting key order. A roll or cast without its payload
// reads as a plain line.
export function readChatMessages(node: unknown): ChatMessage[] {
  const raw = asRecord(node);
  return Object.keys(raw)
    .sort()
    .map(id => {
      const fields = asRecord(raw[id]);
      const isRoll = fields.kind === 'roll' && !!fields.roll;
      const isCast = fields.kind === 'cast' && !!fields.cast;
      return {
        id,
        uid: typeof fields.uid === 'string' ? fields.uid : null,
        name: String(fields.name ?? '') || 'Someone',
        text: String(fields.text ?? ''),
        at: Number(fields.at) || 0,
        kind: isRoll ? 'roll' : isCast ? 'cast' : 'text',
        roll: isRoll ? buildRollFromMessage(fields) : null,
        cast: isCast ? readCast(fields.cast) : null,
      };
    });
}

// Whether a line follows the one before from the same speaker closely enough to drop its name.
export function isChatRunOn(previous: ChatMessage | undefined, message: ChatMessage): boolean {
  return !!previous && previous.uid === message.uid && message.at - previous.at < RUN_ON_MS;
}

// Clock time for today, and the date once it isn't, so a transcript read the next
// session says which evening a line came from.
export function formatChatTime(at: number, now: Date = new Date()): string {
  if (!Number.isFinite(at) || at <= 0) return '';
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const isSameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  return isSameDay ? time : date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' · ' + time;
}

// A cast card's second line: who cast it, and at what level.
export function getCastDetailText(cast: CastPayload): string {
  return [cast.character, getCastLevelText(cast.level, cast.baseLevel, cast.pact)].filter(Boolean).join(' · ');
}

// ─── WRITING ───

// The text to send, trimmed and capped; '' when there is nothing to say.
export function getChatMessageBody(text: string): string {
  return text.trim().slice(0, CHAT_MAX_LEN);
}

// A cast as a chat message's fields, `at` aside. `text` is the whole sentence, for
// a client that draws an unknown kind as a plain line. `level` 0 is a cantrip.
export function buildCastMessage(
  spell: { name: string; school?: string; level: number },
  characterName: string,
  authorName: string,
  slot: { level: number; isPact: boolean } | null,
): { kind: 'cast'; text: string; cast: CastPayload } {
  const character = characterName.trim();
  const level = slot ? slot.level : 0;
  const isPact = !!slot?.isPact;
  const text =
    `${character || authorName} casts ${spell.name}` +
    (level > 0 ? ` at ${getCastLevelText(level, spell.level, isPact)}` : '') +
    '.';
  return {
    kind: 'cast',
    text,
    cast: { spell: spell.name, school: spell.school || '', character, level, baseLevel: spell.level, pact: isPact },
  };
}

// ─── BUBBLES ───
// A new line pops a bubble naming its speaker: a speech bubble, or a roll's total.

export type ChatBubble =
  | { uid: string | null; name: string; text: string }
  | { uid: string | null; name: string; total: number; label: string; crit: CritClass; mode: RollMode };

// One line of the message, cut at a word near the cap; newlines fold to spaces.
export function getBubbleText(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= BUBBLE_MAX_CHARS) return text;
  const cut = text.slice(0, BUBBLE_MAX_CHARS);
  const space = cut.lastIndexOf(' ');
  // Back to a word break unless that would throw away most of the line.
  return (space > BUBBLE_MAX_CHARS * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, '') + '…';
}

// How long a bubble stays up, scaled by what it shows and clamped to a range.
export function getBubbleDuration(bubble: ChatBubble): number {
  const chars = 'text' in bubble ? bubble.text.length : String(bubble.total).length + bubble.label.length;
  return Math.max(BUBBLE_MIN_MS, Math.min(BUBBLE_MAX_MS, BUBBLE_MIN_MS + chars * BUBBLE_MS_PER_CHAR));
}

// The bubbles for the messages not seen before, and the ids now seen. `seenIds` is
// null until the first snapshot: joining delivers the whole tail, and none of that
// backlog is news. Your own roll never bubbles, since it would give the number
// away before your own roll display lands.
export function getNewChatBubbles(
  seenIds: ReadonlySet<string> | null,
  messages: readonly ChatMessage[],
  ownUid: string | null,
): { seenIds: Set<string>; bubbles: ChatBubble[] } {
  const isFirstSnapshot = seenIds === null;
  const seen = new Set(seenIds ?? []);
  const bubbles: ChatBubble[] = [];
  messages.forEach(message => {
    if (seen.has(message.id)) return;
    seen.add(message.id);
    if (isFirstSnapshot) return;
    if (message.roll) {
      if (message.uid === ownUid) return;
      const roll = message.roll;
      bubbles.push({
        uid: message.uid,
        name: message.name,
        total: roll.total,
        label: roll.label,
        crit: getRollCritClass(roll),
        mode: roll.mode,
      });
      return;
    }
    const text = getBubbleText(message.text);
    if (text) bubbles.push({ uid: message.uid, name: message.name, text });
  });
  return { seenIds: seen, bubbles };
}
