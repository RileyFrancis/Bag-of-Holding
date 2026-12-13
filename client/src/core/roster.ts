// ─── roster.ts ───
// The account's roster as the home screen works it: which slots are placeholders,
// adding, editing and deleting characters, and what a roster card says. Ported
// from the root characters.js; every function returns a new state.
//
// The roster is never empty: deleting the last character hands back a placeholder.
// A placeholder is judged by content (isUntouchedSlot()), not a flag, because a
// commit rebuilds the slot; it is never drawn as a card, and any new character
// replaces it.
import { ensureCharacter, getCustomItemTemplates, isLiveStateOwnCharacter, type AppState } from './app-state.ts';
import { normalizeCampaignSettings, type CampaignSettings } from './campaigns.ts';
import { createBlankCharacterMeta, getClassEntries, normalizeCharacterMeta, type CharacterMeta } from './character.ts';
import type { HomebrewEntry } from './homebrew.ts';
import { createCharacterSlot, type CharacterSlot } from './save-payload.ts';

// The roster in the order the characters were created.
export function getCharacterSlots(state: AppState): CharacterSlot[] {
  return Object.values(state.characters);
}

// Whether a slot is an untouched placeholder: no items, nothing equipped, no custom
// items, and a blank character. The active slot is read from the working copy,
// which is newer than the slot.
export function isUntouchedSlot(state: AppState, slot: CharacterSlot, defaultItemIds: ReadonlySet<string>): boolean {
  const id = slot.character.id;
  const isLive = id === state.activeCharacterId && isLiveStateOwnCharacter(state);
  const character = isLive ? state.character : slot.character;
  const instances = isLive ? state.instances : slot.instances;
  const equipped = isLive ? state.equipped : slot.equipped;
  const db = isLive ? getCustomItemTemplates(state.db, state.instances, defaultItemIds) : slot.db;
  if (Object.keys(instances ?? {}).length) return false;
  if (Object.values(equipped ?? {}).some(Boolean)) return false;
  if (Object.keys(db ?? {}).length) return false;
  // Both through the normalizer with one id, so key order and unknown keys agree.
  const blank = normalizeCharacterMeta({ ...createBlankCharacterMeta(), id }, id);
  return JSON.stringify(normalizeCharacterMeta(character, id)) === JSON.stringify(blank);
}

// A first visit, in effect: nobody made yet and no table to go back to.
export function isWelcomeVisit(state: AppState, defaultItemIds: ReadonlySet<string>): boolean {
  if (state.party.active) return false;
  if (Object.keys(state.campaigns ?? {}).length) return false;
  return getCharacterSlots(state).every(slot => isUntouchedSlot(state, slot, defaultItemIds));
}

// The slots drawn as roster cards: every one but the placeholders.
export function getRosterCardSlots(state: AppState, defaultItemIds: ReadonlySet<string>): CharacterSlot[] {
  return getCharacterSlots(state).filter(slot => !isUntouchedSlot(state, slot, defaultItemIds));
}

// A GM is running the table, not playing a character, so their cards aren't selectable.
export function canSelectCharacter(state: AppState): boolean {
  return !(state.party.active && state.party.role === 'gm');
}

// Removes every placeholder but `keepId`, so a new character replaces the one
// nobody made. Never the active slot: a GM's working copy may still sit on it.
export function dropUntouchedSlotsExcept(
  state: AppState,
  keepId: string,
  defaultItemIds: ReadonlySet<string>,
): AppState {
  const characters = { ...state.characters };
  getCharacterSlots(state).forEach(slot => {
    const id = slot.character.id;
    if (id !== keepId && id !== state.activeCharacterId && isUntouchedSlot(state, slot, defaultItemIds)) {
      delete characters[id];
    }
  });
  return { ...state, characters };
}

// Adds a character to the roster without activating it; returns the state and its id.
export function addCharacter(state: AppState, meta: unknown): { state: AppState; id: string } {
  const slot = createCharacterSlot(meta);
  const id = slot.character.id;
  return { state: { ...state, characters: { ...state.characters, [id]: slot } }, id };
}

// Deletes a character. Deleting the active one falls back to another, or mints a placeholder.
export function deleteCharacter(
  state: AppState,
  id: string,
  usableHomebrewItems: readonly HomebrewEntry[] = [],
): AppState {
  if (!state.characters[id]) return state;
  const characters = { ...state.characters };
  delete characters[id];
  if (state.activeCharacterId !== id) return { ...state, characters };
  return ensureCharacter({ ...state, characters, activeCharacterId: null }, usableHomebrewItems);
}

// Writes a character's details to its slot, and to the working copy when that
// character is the one on screen and your own.
export function updateCharacterMeta(state: AppState, id: string, meta: Partial<CharacterMeta>): AppState {
  const slot = state.characters[id];
  if (!slot) return state;
  const character = normalizeCharacterMeta({ ...slot.character, ...meta }, id);
  const next: AppState = { ...state, characters: { ...state.characters, [id]: { ...slot, character } } };
  if (state.activeCharacterId === id && isLiveStateOwnCharacter(state)) next.character = { ...character };
  return next;
}

// Writes details to whoever is on screen, yours or (for a GM) a player's.
export function applyMetaToLiveCharacter(state: AppState, meta: Partial<CharacterMeta>): AppState {
  return { ...state, character: normalizeCharacterMeta({ ...state.character, ...meta }, state.character.id ?? null) };
}

// ─── WHAT A CARD SAYS ───

// "Fighter" for one class, "Warlock 5 / Bard 2" for a multiclass: the per-class
// level is worth saying only when there is more than one.
export function describeCharacterClasses(character: unknown): string {
  const entries = getClassEntries(character);
  if (!entries.length) return '';
  if (entries.length === 1) return entries[0].name;
  return entries.map(e => `${e.name} ${e.level}`).join(' / ');
}

// A card's footer: "STR 14 · 3 items".
export function getRosterCardFooter(slot: CharacterSlot): string {
  const count = Object.keys(slot.instances ?? {}).length;
  return `STR ${slot.character.strength} · ${count} item${count === 1 ? '' : 's'}`;
}

// The confirmation a delete asks for.
export function getDeleteCharacterMessage(slot: CharacterSlot): string {
  const count = Object.keys(slot.instances ?? {}).length;
  return (
    `Delete ${slot.character.name}?\n\n` +
    `Their ${count} item${count === 1 ? '' : 's'} and equipment go with them. This cannot be undone.`
  );
}

// ─── CAMPAIGN RULES ───

// The rules the active character plays by: the table they sit at, else the most
// recently played campaign they are seated in, else the defaults. A live party's
// own settings arrive in stage 6.
export function getActiveCampaignSettings(state: AppState): CampaignSettings {
  if (state.party.active) return normalizeCampaignSettings(null);
  const bookmark = Object.values(state.campaigns)
    .sort((a, b) => b.lastPlayed - a.lastPlayed)
    .find(c => c.role === 'player' && c.characterId === state.activeCharacterId);
  return normalizeCampaignSettings(bookmark?.settings);
}
