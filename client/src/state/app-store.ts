// ─── app-store.ts ───
// The app state store: the root `state` shape (core/app-state.ts) plus the session
// around it (auth, cloud status, the open conflict). Components read it with
// useAppStore(selector); everything that writes goes through the functions here.
import { create } from 'zustand';

import type { AuthState } from '@/core/account.ts';
import {
  applySavePayload,
  commitActiveCharacter,
  createInitialAppState,
  ensureCharacter,
  getSavePayload,
  type AppState,
} from '@/core/app-state.ts';
import type { CloudConflict, CloudStatus } from '@/core/cloud-sync.ts';
import type { GridId } from '@/core/inventory.ts';
import { normalizeFolderPrefs, parseItemSortPrefs, type FolderPrefs, type ItemSortPrefs } from '@/core/item-browse.ts';
import type { SavePayload } from '@/core/save-payload.ts';
import { createDefaultSpellbookPrefs, type SpellbookPrefs } from '@/core/spellbook.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { HAS_FIREBASE_CONFIG } from '@/firebase/firebase-app';

import { readLocalSave, writeLocalSave } from './local-save';

export type SessionState = {
  // The device save has been read; nothing may save or sync before it is.
  isLoaded: boolean;
  hasLocalSave: boolean;
  auth: AuthState;
  // False when this build has no Firebase config (or it failed to start), so there are no accounts.
  isFirebaseAvailable: boolean;
  cloudStatus: CloudStatus;
  cloudDetail: string;
  cloudConflict: CloudConflict | null;
  // Short rests taken alone since the last long rest; not saved, as in the root app.
  shortRestsSpent: number;
  // Which page of the character screen is open.
  characterView: CharacterView;
  // The spellbook's filters and sort: this device's own, never in the save (spellbook-edits.ts).
  spellbookPrefs: SpellbookPrefs;
  // The grid on screen (null the main inventory, else a container's interior) and
  // the item held to be placed by tapping a spot; session only.
  inventoryGridId: GridId;
  heldItem: HeldItem | null;
  // The inventory's layout and the Browse list's folders and sort: this device's own (inventory-edits.ts).
  inventoryPrefs: InventoryPrefs;
};

export type CharacterView = 'inventory' | 'sheet' | 'spells';

// An item waiting to be put down: a new copy of a template, or an owned instance being moved.
export type HeldItem = { templateId: string; instanceId: string | null; rotation: number };

export type InventoryPrefs = { isListLayout: boolean; folders: FolderPrefs; sort: ItemSortPrefs };

export type AppStore = AppState & SessionState;

// Homebrew items enabled for the active character; filled once homebrew access is ported.
const USABLE_HOMEBREW_ITEMS = [] as const;

export const useAppStore = create<AppStore>()(() => ({
  ...createInitialAppState(),
  isLoaded: false,
  hasLocalSave: false,
  auth: { user: null, ready: false },
  // Corrected at boot if Firebase fails to start.
  isFirebaseAvailable: HAS_FIREBASE_CONFIG,
  cloudStatus: 'off',
  cloudDetail: '',
  cloudConflict: null,
  shortRestsSpent: 0,
  characterView: 'inventory',
  spellbookPrefs: createDefaultSpellbookPrefs(),
  inventoryGridId: null,
  heldItem: null,
  inventoryPrefs: { isListLayout: false, folders: normalizeFolderPrefs(null), sort: parseItemSortPrefs(null) },
}));

// ─── THE SAVE ───

// The account save as it stands, with the working copy committed into it when it's yours.
export function getCurrentSavePayload(): SavePayload {
  return getSavePayload(useAppStore.getState(), DEFAULT_ITEM_CATALOGUE.ids);
}

// Reads this device's save into the store (or mints the placeholder character); runs once at boot.
export async function loadDeviceSave(): Promise<void> {
  const { exists, payload } = await readLocalSave();
  useAppStore.setState(state => ({
    ...ensureCharacter(applySavePayload(state, payload, USABLE_HOMEBREW_ITEMS), USABLE_HOMEBREW_ITEMS),
    hasLocalSave: exists,
    isLoaded: true,
  }));
}

// Whether the working copy is a player's sheet a GM is editing, which must never
// overwrite the GM's own save.
function isGmEditingPlayer(state: AppState): boolean {
  return state.party.active && state.party.role === 'gm' && state.party.viewingPlayerId !== null;
}

// Commits the working copy and writes the account save to this device.
async function writeDeviceSave(): Promise<void> {
  const committed = commitActiveCharacter(useAppStore.getState(), DEFAULT_ITEM_CATALOGUE.ids);
  useAppStore.setState({ characters: committed.characters, hasLocalSave: true });
  await writeLocalSave(getCurrentSavePayload());
}

// Saves the account on this device. Returns false (saving nothing) before the device
// save has loaded or while a GM edits a player's sheet.
export async function saveOnDevice(): Promise<boolean> {
  const state = useAppStore.getState();
  if (!state.isLoaded || isGmEditingPlayer(state)) return false;
  await writeDeviceSave();
  return true;
}

// Replaces the account with a save pulled from the cloud and stores it on this device.
export async function applyPulledSave(payload: unknown): Promise<void> {
  useAppStore.setState(state => applySavePayload(state, payload, USABLE_HOMEBREW_ITEMS));
  await writeDeviceSave();
}
