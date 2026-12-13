// ─── spellbook-edits.ts ───
// The Spells view's writes: the device's spellbook preferences (filters and sort,
// stored under the root app's localStorage key and never in the save), picking
// spells, ticking slots, and casting. Character edits go through
// character-edits.ts, so they commit and save like any sheet edit.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { isSheetReadOnly } from '@/core/app-state.ts';
import type { SpellDef } from '@/core/game-data.ts';
import {
  getCastLevelText,
  getCastOptions,
  getSpellSlotsUsed,
  setSpellSlotsLeft,
  setSpellSlotsUsed,
  toggleKnownSpell,
  type CastOption,
  type SlotPool,
} from '@/core/spell-slots.ts';
import { getCastSentence, normalizeSpellbookPrefs, type SpellbookPrefs } from '@/core/spellbook.ts';

import { useAppStore, type CharacterView } from './app-store';
import { updateLiveCharacter } from './character-edits';
import { getGameData } from './game-data';
import { postCastToChat } from './table-talk';

const SPELLBOOK_PREFS_KEY = 'dnd_inventory_spellbook'; // the root spells.js key

// ─── PREFERENCES ───

// Reads this device's spellbook preferences into the store; run once at boot.
export async function loadSpellbookPrefs(): Promise<void> {
  let raw: unknown = null;
  try {
    raw = JSON.parse((await AsyncStorage.getItem(SPELLBOOK_PREFS_KEY)) ?? 'null');
  } catch {
    // Unreadable prefs are only furniture: start from the defaults.
  }
  useAppStore.setState({ spellbookPrefs: normalizeSpellbookPrefs(raw) });
}

// Replaces the spellbook preferences and stores them on this device.
export function setSpellbookPrefs(prefs: SpellbookPrefs): void {
  useAppStore.setState({ spellbookPrefs: prefs });
  void AsyncStorage.setItem(SPELLBOOK_PREFS_KEY, JSON.stringify(prefs)).catch(() => {});
}

// Opens a page of the character screen.
export function setCharacterView(view: CharacterView): void {
  useAppStore.setState({ characterView: view });
}

// ─── PICKS AND SLOTS ───

// Picks a spell, or drops it if already picked.
export function toggleSpellKnown(spellId: string): void {
  updateLiveCharacter(c => ({ ...c, knownSpells: toggleKnownSpell(c.knownSpells, spellId) }));
}

// Sets how many slots of one level are left, as ticking a paper tracker does.
export function setSlotsLeft(pool: SlotPool, level: number, total: number, left: number): void {
  updateLiveCharacter(c => ({ ...c, spellSlotsUsed: setSpellSlotsLeft(c, pool, level, total, left) }));
}

// ─── CASTING ───

export type CastResult = { isCast: true; text: string } | { isCast: false; text: string };

// Casts a spell: a levelled one spends a slot of the chosen pool and level, read
// fresh off the character (a sync may have spent it meanwhile). Says what happened,
// or why nothing did. At a table the cast is also said in the chat.
export function castSpell(spell: SpellDef, chosen: Pick<CastOption, 'pool' | 'level'> | null): CastResult {
  const state = useAppStore.getState();
  if (isSheetReadOnly(state)) return { isCast: false, text: 'This sheet is read-only.' };
  const name = state.character.name.trim() || 'Unnamed Hero';
  if (spell.level === 0) {
    postCastToChat(spell, null);
    return { isCast: true, text: getCastSentence(name, spell, null) };
  }

  const option = chosen
    ? getCastOptions(state.character, getGameData(), spell).find(
        o => o.pool === chosen.pool && o.level === chosen.level,
      )
    : null;
  if (!option || option.left <= 0) return { isCast: false, text: `No slot left to cast ${spell.name} at that level.` };
  updateLiveCharacter(c => ({
    ...c,
    spellSlotsUsed: setSpellSlotsUsed(
      c,
      option.pool,
      option.level,
      getSpellSlotsUsed(c, option.pool, option.level) + 1,
    ),
  }));
  postCastToChat(spell, { level: option.level, isPact: option.pool === 'pact' });
  const levelText = getCastLevelText(option.level, spell.level, option.pool === 'pact');
  return { isCast: true, text: getCastSentence(name, spell, levelText) };
}
