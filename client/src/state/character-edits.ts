// ─── character-edits.ts ───
// Every change to the character on screen and to the roster, wired to the store:
// sheet edits, picks, statuses, rests, and Character Setup's create, edit and
// delete. Each applies a pure move from core/, commits the working copy to its
// slot (as the root's save does on every edit), and schedules the save.
import {
  activateCharacter,
  commitActiveCharacter,
  isLiveStateOwnCharacter,
  isSheetReadOnly,
  type AppState,
} from '@/core/app-state.ts';
import type { CharacterMeta } from '@/core/character.ts';
import type { GrantableSlot } from '@/core/effects.ts';
import type { ChoiceEdit } from '@/core/feature-choices.ts';
import { getActiveCampaignSettings } from '@/core/homebrew-access.ts';
import { claimShortRest, getPartyShortRestsLeft } from '@/core/party-rest.ts';
import { noteActiveCharacterForCampaign } from '@/core/party.ts';
import {
  applyHitDiceRoll,
  applyLongRestRecovery,
  applyShortRestRecovery,
  consumeFood,
  getHitDiceStatus,
  getShortRestsLeft,
  getSpendableHitDice,
  rollDice,
  type FoodPick,
} from '@/core/rest.ts';
import {
  addCharacter,
  applyMetaToLiveCharacter,
  canSelectCharacter,
  deleteCharacter,
  dropUntouchedSlotsExcept,
  updateCharacterMeta,
} from '@/core/roster.ts';
import { commitSheetSlot, setSheetPath } from '@/core/sheet-edit.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { getFirebase } from '@/firebase/firebase-app';
import { transactPath } from '@/firebase/party-database';
import { showNotice } from '@/ui/confirm';

import { scheduleSaveAndSync } from './account-sync';
import { useAppStore, withUsableHomebrewItems, type AppStore } from './app-store';
import { getGameData, getItemTemplates } from './game-data';

function getState(): AppStore {
  return useAppStore.getState();
}

// Writes a new state after any edit: runs what follows every change to the
// working copy (Strength's mirror, and on your own character any item grant a
// pick or level has made due), commits it to its slot, and schedules the save.
function setCommitted(state: AppState): void {
  const slot = commitSheetSlot(
    { character: state.character, instances: state.instances, equipped: state.equipped },
    getGameData(),
    getItemTemplates(state.db),
    isLiveStateOwnCharacter(state) && !isSheetReadOnly(state),
  );
  const committed = commitActiveCharacter({ ...state, ...slot }, DEFAULT_ITEM_CATALOGUE.ids);
  useAppStore.setState({
    characters: committed.characters,
    activeCharacterId: committed.activeCharacterId,
    character: committed.character,
    instances: committed.instances,
    equipped: committed.equipped,
    equipLayout: committed.equipLayout,
    db: committed.db,
  });
  scheduleSaveAndSync();
}

// ─── THE SHEET ───

// Whether the sheet on screen may be edited from here.
export function canEditSheet(): boolean {
  return !isSheetReadOnly(getState());
}

export type WorkingCopy = Pick<AppState, 'character' | 'instances' | 'equipped' | 'equipLayout' | 'db'>;

// Applies an edit to any part of the working copy (items, equip layout, custom
// templates), unless the sheet is another member's. Returns whether it changed anything.
export function applyWorkingCopyEdit(edit: (copy: WorkingCopy) => Partial<WorkingCopy> | null): boolean {
  const state = getState();
  if (isSheetReadOnly(state)) return false;
  const edited = edit(state);
  if (!edited) return false;
  setCommitted({ ...state, ...edited });
  return true;
}

// Applies an edit to the working copy's character and items, unless the sheet is
// another member's; a null edit changes nothing.
function applySlotEdit(edit: (slot: GrantableSlot) => GrantableSlot | null): void {
  const state = getState();
  if (isSheetReadOnly(state)) return;
  const edited = edit({ character: state.character, instances: state.instances, equipped: state.equipped });
  if (edited) setCommitted({ ...state, ...edited });
}

// Writes one sheet field by its dotted path (`hp.current`, `skillProf.arcana`).
export function setSheetValue(path: string, value: unknown): void {
  applySlotEdit(slot => ({ ...slot, character: setSheetPath(slot.character, path, value) }));
}

// Replaces the character through `update`; null leaves it alone.
export function updateLiveCharacter(update: (character: CharacterMeta) => CharacterMeta | null): void {
  applySlotEdit(slot => {
    const character = update(slot.character);
    return character ? { ...slot, character } : null;
  });
}

// Applies a pick, feat or undo from core/feature-choices.ts; null changes nothing.
export function applyChoiceEdit(edit: (slot: GrantableSlot) => ChoiceEdit | GrantableSlot | null): void {
  applySlotEdit(slot => {
    const result = edit(slot);
    if (!result) return null;
    return 'touchesStrength' in result ? result.slot : result;
  });
}

// ─── RESTS ───

// Whether rests are the party's, kept at `parties/<code>/rest`, rather than this device's.
export function isPartyRest(state: AppStore): boolean {
  return state.party.active && !!state.party.code && !!getFirebase();
}

// The short rests left before the next long rest: the party's shared count, or
// solo play's count for the session.
export function getShortRestsLeftNow(state: AppStore): number {
  const perLongRest = getActiveCampaignSettings(state).shortRest.perLongRest;
  if (isPartyRest(state)) return getPartyShortRestsLeft(state.partyRest, perLongRest);
  return getShortRestsLeft(perLongRest, state.shortRestsSpent);
}

// Spends one of the party's short rests. A transaction, so two players resting at
// once can't both take the last one. Resolves whether it was taken.
async function claimPartyShortRest(state: AppStore): Promise<boolean> {
  const firebase = getFirebase();
  if (!firebase || !state.party.code) return false;
  const perLongRest = getActiveCampaignSettings(state).shortRest.perLongRest;
  try {
    const { committed } = await transactPath(firebase.db, `parties/${state.party.code}/rest/shortRestsLeft`, current =>
      claimShortRest(current, perLongRest),
    );
    return committed;
  } catch (error) {
    showNotice('Could not take a short rest: ' + String((error as Error)?.message ?? error));
    return false;
  }
}

export type ShortRestOutcome = 'hitDice' | { title: string; text: string };

// Takes a short rest: Pact Magic back and any fixed healing. Resolves 'hitDice'
// when the campaign heals by Hit Dice and some are left to spend, otherwise the
// notice to show. Null when no short rest is left or the sheet isn't yours.
export async function takeShortRest(): Promise<ShortRestOutcome | null> {
  const state = getState();
  if (!canSelectCharacter(state) || isSheetReadOnly(state) || getShortRestsLeftNow(state) <= 0) return null;
  if (isPartyRest(state)) {
    if (!(await claimPartyShortRest(state))) return null;
  } else {
    useAppStore.setState({ shortRestsSpent: state.shortRestsSpent + 1 });
  }
  const shortRest = getActiveCampaignSettings(getState()).shortRest;
  let healed = 0;
  updateLiveCharacter(character => {
    const result = applyShortRestRecovery(character, getGameData(), shortRest);
    healed = result.healed;
    return result.character;
  });

  if (shortRest.healing === 'percent') {
    return {
      title: 'Short rest',
      text: healed ? `You catch your breath and recover ${healed} HP.` : 'You catch your breath.',
    };
  }
  if (shortRest.healing === 'none') return { title: 'Short rest', text: 'You catch your breath.' };
  if (getHitDiceStatus(getState().character).left > 0) return 'hitDice';
  return { title: 'Short rest', text: 'You catch your breath. No Hit Dice are left to spend.' };
}

// Rolls `count` Hit Dice and heals by them. Returns the HP gained, or null when nothing was rolled.
export function spendHitDice(count: number): number | null {
  const state = getState();
  if (isSheetReadOnly(state)) return null;
  const n = getSpendableHitDice(state.character, count);
  if (!n) return null;
  const result = applyHitDiceRoll(state.character, getGameData(), rollDice(getHitDiceStatus(state.character).faces, n));
  if (!result) return null;
  updateLiveCharacter(() => result.character);
  return result.healed;
}

// The character wakes from a long rest: the food is eaten and they recover by the
// table's rules. Your own character only.
export function applyLongRest(food: FoodPick[]): void {
  const state = getState();
  if (!canSelectCharacter(state) || isSheetReadOnly(state)) return;
  const templates = getItemTemplates(state.db);
  const longRest = getActiveCampaignSettings(state).longRest;
  applySlotEdit(slot => ({
    ...slot,
    instances: consumeFood(slot.instances, slot.equipped, templates, food) ?? slot.instances,
    character: applyLongRestRecovery(slot.character, getGameData(), longRest),
  }));
}

// Takes a long rest alone: the picked food is eaten, the short rests come back,
// and the character recovers.
export function takeSoloLongRest(food: FoodPick[]): void {
  applyLongRest(food);
  useAppStore.setState({ shortRestsSpent: 0 });
}

// ─── THE ROSTER ───

// Makes another roster character the live one, committing the current one first.
export function switchActiveCharacter(id: string): void {
  const state = getState();
  if (!canSelectCharacter(state) || state.activeCharacterId === id) return;
  useAppStore.setState({ inventoryGridId: null, heldItem: null });
  const activated = withUsableHomebrewItems({ ...state, ...activateCharacter(state, id, DEFAULT_ITEM_CATALOGUE.ids) });
  // A seated player switching characters changes who sits in that seat.
  useAppStore.setState({ campaigns: noteActiveCharacterForCampaign(activated) });
  setCommitted(activated);
}

// Adds a character from Character Setup. Anyone but a GM goes straight to it;
// either way it replaces the placeholder. Returns its id.
export function createCharacterFromSetup(fields: Partial<CharacterMeta>): string {
  const added = addCharacter(getState(), fields);
  let state = added.state;
  // Activated first, which moves the working copy off the placeholder it replaces.
  if (canSelectCharacter(state)) {
    state = withUsableHomebrewItems({
      ...getState(),
      ...activateCharacter(state, added.id, DEFAULT_ITEM_CATALOGUE.ids),
    });
  }
  setCommitted(dropUntouchedSlotsExcept(state, added.id, DEFAULT_ITEM_CATALOGUE.ids));
  return added.id;
}

// Saves Character Setup for a roster slot, or with no id for whoever is on screen.
export function saveCharacterSetup(id: string | null, fields: Partial<CharacterMeta>): void {
  const state = getState();
  if (id) {
    setCommitted(updateCharacterMeta(state, id, fields));
    return;
  }
  if (isSheetReadOnly(state)) return;
  applySlotEdit(slot => ({ ...slot, character: applyMetaToLiveCharacter(state, fields).character }));
}

// Deletes a character; deleting the active one falls back to another, or a placeholder.
export function deleteRosterCharacter(id: string): void {
  const state = getState();
  setCommitted(withUsableHomebrewItems({ ...state, ...deleteCharacter(state, id) }));
}
