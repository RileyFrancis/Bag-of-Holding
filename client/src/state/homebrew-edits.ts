// ─── homebrew-edits.ts ───
// The homebrew section's writes: the moves in core/homebrew-tree.ts applied to the
// account's store, then saved, and which of its folders are open (this device's own,
// under the root app's key and never in the save).
import AsyncStorage from '@react-native-async-storage/async-storage';

import type { HomebrewKind } from '@/core/constants.ts';
import { setHomebrewAccess } from '@/core/homebrew-access.ts';
import {
  addHomebrewEntry,
  createHomebrewFolder,
  createHomebrewId,
  deleteHomebrewEntry,
  deleteHomebrewFolder,
  moveHomebrewNode,
  renameHomebrewFolder,
  updateHomebrewEntry,
  type OpenFolders,
} from '@/core/homebrew-tree.ts';
import type { Homebrew } from '@/core/homebrew.ts';
import { asRecord, type UnknownRecord } from '@/core/untyped.ts';

import { scheduleSaveAndSync } from './account-sync';
import { useAppStore, withUsableHomebrewItems } from './app-store';
import { applyWorkingCopyEdit } from './character-edits';

const OPEN_FOLDERS_KEY = 'dnd_inventory_homebrew_open'; // the root homebrew.js key

// ─── OPEN FOLDERS ───

// Reads which homebrew folders are open on this device; run once at boot.
export async function loadHomebrewPrefs(): Promise<void> {
  let raw: unknown = null;
  try {
    raw = JSON.parse((await AsyncStorage.getItem(OPEN_FOLDERS_KEY)) ?? 'null');
  } catch {
    // Unreadable furniture: every folder starts closed.
  }
  const ids = Object.entries(asRecord(raw)).flatMap(([id, isOpen]) => (isOpen ? [id] : []));
  useAppStore.setState({ homebrewOpenFolders: Object.fromEntries(ids.map(id => [id, true])) });
}

// Opens or closes a folder in the tree.
export function setHomebrewFolderOpen(id: string, isOpen: boolean): void {
  const { [id]: _was, ...others } = useAppStore.getState().homebrewOpenFolders;
  const homebrewOpenFolders: OpenFolders = isOpen ? { ...others, [id]: true } : others;
  useAppStore.setState({ homebrewOpenFolders });
  void AsyncStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify(homebrewOpenFolders)).catch(() => {});
}

// ─── THE STORE ───

// Writes an edited store. What is usable may have changed, so the homebrew items are
// laid in again and the working copy committed (a new tag may owe it an item).
function setHomebrew(homebrew: Homebrew): void {
  const state = useAppStore.getState();
  if (homebrew === state.homebrew) return;
  useAppStore.setState(withUsableHomebrewItems({ ...state, homebrew }));
  // On another member's sheet there is nothing of ours to commit, only the store to save.
  if (!applyWorkingCopyEdit(() => ({}))) scheduleSaveAndSync();
}

function getHomebrew(): Homebrew {
  return useAppStore.getState().homebrew;
}

// Saves an entry's data from the editor: over the entry with `id`, or as a new one.
export function saveHomebrewEntry(id: string | null, kind: HomebrewKind, data: UnknownRecord): void {
  setHomebrew(
    id
      ? updateHomebrewEntry(getHomebrew(), id, data)
      : addHomebrewEntry(getHomebrew(), createHomebrewId('hb_'), kind, data),
  );
}

// Deletes an entry.
export function removeHomebrewEntry(id: string): void {
  setHomebrew(deleteHomebrewEntry(getHomebrew(), id));
}

// Adds a folder at the top level, or inside another, which opens to show it.
export function addHomebrewFolder(name: string, parentId: string | null = null): void {
  setHomebrew(createHomebrewFolder(getHomebrew(), createHomebrewId('hbf_'), name, parentId));
  if (parentId) setHomebrewFolderOpen(parentId, true);
}

// Renames a folder.
export function renameHomebrewFolderTo(id: string, name: string): void {
  setHomebrew(renameHomebrewFolder(getHomebrew(), id, name));
}

// Deletes a folder; what it holds moves up a level.
export function removeHomebrewFolder(id: string): void {
  setHomebrew(deleteHomebrewFolder(getHomebrew(), id));
  setHomebrewFolderOpen(id, false);
}

// Moves a file or folder into a folder (which opens to show it), or to the top level.
export function moveHomebrew(key: string, targetId: string | null): void {
  setHomebrew(moveHomebrewNode(getHomebrew(), key, targetId));
  if (targetId) setHomebrewFolderOpen(targetId, true);
}

// Turns a campaign or character on or off for a file or folder.
export function setHomebrewEnabled(
  key: string,
  list: 'campaigns' | 'characters',
  target: string,
  isEnabled: boolean,
): void {
  setHomebrew(setHomebrewAccess(getHomebrew(), key, list, target, isEnabled));
}
