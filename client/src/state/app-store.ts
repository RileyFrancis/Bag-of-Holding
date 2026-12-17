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
  syncHomebrewItems,
  type AppState,
} from '@/core/app-state.ts';
import type { ChatBubble, ChatMessage } from '@/core/chat.ts';
import type { CloudConflict, CloudStatus } from '@/core/cloud-sync.ts';
import type { Roll } from '@/core/dice.ts';
import { getUsableHomebrew } from '@/core/homebrew-access.ts';
import type { OpenFolders } from '@/core/homebrew-tree.ts';
import type { HomebrewEntry } from '@/core/homebrew.ts';
import type { GridId } from '@/core/inventory.ts';
import { normalizeFolderPrefs, parseItemSortPrefs, type FolderPrefs, type ItemSortPrefs } from '@/core/item-browse.ts';
import type { PartyRest } from '@/core/party-rest.ts';
import type { SavePayload } from '@/core/save-payload.ts';
import type { Shop } from '@/core/shop.ts';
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
  // The homebrew folders open in the home screen's tree: this device's own (homebrew-edits.ts).
  homebrewOpenFolders: OpenFolders;
  // The live table (party-session.ts): read-through caches of the campaign's nodes, never saved.
  // `lastSeen` stamps are server time, read against this offset.
  serverTimeOffset: number;
  // Server time as of the last roster snapshot or presence sweep: online dots are read
  // against it, so a claim lapsing with time alone (which no snapshot announces) redraws.
  presenceClock: number;
  shops: Record<string, Shop>;
  chatMessages: ChatMessage[];
  partyRest: PartyRest;
  // Lines just said or rolled at the table, shown for a few seconds each (table-talk.ts).
  chatBubbles: ShownBubble[];
  // Your own rolls, newest last; session only, never synced.
  rollHistory: Roll[];
  // A rest's outcome, shown briefly.
  restNotice: { title: string; text: string } | null;
  // A GM opened the decision on this long rest request before everyone answered.
  restPeekId: string | null;
};

export type ShownBubble = { id: number; bubble: ChatBubble; until: number };

export type CharacterView = 'inventory' | 'sheet' | 'spells';

// An item waiting to be put down: a new copy of a template, or an owned instance being moved.
export type HeldItem = { templateId: string; instanceId: string | null; rotation: number };

export type InventoryPrefs = { isListLayout: boolean; folders: FolderPrefs; sort: ItemSortPrefs };

export type AppStore = AppState & SessionState;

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
  homebrewOpenFolders: {},
  serverTimeOffset: 0,
  presenceClock: 0,
  shops: {},
  chatMessages: [],
  partyRest: {},
  chatBubbles: [],
  rollHistory: [],
  restNotice: null,
  restPeekId: null,
}));

// ─── USABLE HOMEBREW ───

// The homebrew items usable on the sheet on screen (core/homebrew-access.ts).
export function getUsableHomebrewItems(state: AppStore): HomebrewEntry[] {
  const uid = state.auth.user?.uid ?? null;
  return getUsableHomebrew(state, DEFAULT_ITEM_CATALOGUE.ids, uid).filter(entry => entry.kind === 'item');
}

// The working copy with the usable homebrew items laid into its templates. Run after
// anything that changes what is usable or whose sheet is on screen.
export function withUsableHomebrewItems<T extends AppStore>(state: T): T {
  return { ...state, db: syncHomebrewItems(state.db, state.instances, getUsableHomebrewItems(state)) };
}

// ─── THE SAVE ───

// The account save as it stands, with the working copy committed into it when it's yours.
export function getCurrentSavePayload(): SavePayload {
  return getSavePayload(useAppStore.getState(), DEFAULT_ITEM_CATALOGUE.ids);
}

// Reads this device's save into the store (or mints the placeholder character); runs once at boot.
export async function loadDeviceSave(): Promise<void> {
  const { exists, payload } = await readLocalSave();
  useAppStore.setState(state => ({
    ...withUsableHomebrewItems({ ...state, ...ensureCharacter(applySavePayload(state, payload)) }),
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
  useAppStore.setState(state => withUsableHomebrewItems({ ...state, ...applySavePayload(state, payload) }));
  await writeDeviceSave();
}
