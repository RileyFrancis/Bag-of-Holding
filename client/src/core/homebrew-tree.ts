// ─── homebrew-tree.ts ───
// Edits to the account's homebrew store, its file tree as rows, and the "Enabled
// for" panel's targets. Ported from the root homebrew.js and homebrew-share.js.
// Every edit returns a new store; one that changes nothing returns the same object.
import type { AppState } from './app-state.ts';
import { HOMEBREW_KINDS, type HomebrewKind } from './constants.ts';
import {
  getCampaignSettings,
  getHomebrewAccess,
  getHomebrewEffectiveAccess,
  getHomebrewParentId,
  type HomebrewFile,
} from './homebrew-access.ts';
import type { Homebrew, HomebrewEntry, HomebrewFolder } from './homebrew.ts';
import { getCampaignDisplayName, getCampaignList } from './party.ts';
import { getRosterCardSlots } from './roster.ts';
import type { UnknownRecord } from './untyped.ts';

// Which folders are open, by id: this device's own, never in the save.
export type OpenFolders = Record<string, boolean>;

export type HomebrewTreeRow =
  | { type: 'folder'; key: string; folder: HomebrewFolder; depth: number; fileCount: number; isOpen: boolean }
  | { type: 'file'; key: string; file: HomebrewFile; depth: number };

// The label of a homebrew kind id ('class' → 'Class').
export function getHomebrewKindLabel(kind: string): string {
  return HOMEBREW_KINDS.find(k => k.id === kind)?.label ?? kind;
}

// A fresh id: 'hb_' for an entry, 'hbf_' for a folder.
export function createHomebrewId(prefix: 'hb_' | 'hbf_'): string {
  return prefix + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _dropped, ...rest } = record;
  return rest;
}

// ─── ENTRIES ───

// The store with a new entry at the top level of the tree.
export function addHomebrewEntry(homebrew: Homebrew, id: string, kind: HomebrewKind, data: UnknownRecord): Homebrew {
  const entry: HomebrewEntry = { ...data, id, kind, name: String(data.name ?? 'Untitled') };
  return { ...homebrew, entries: { ...homebrew.entries, [id]: entry } };
}

// The store with an entry's data replaced, keeping its id and kind.
export function updateHomebrewEntry(homebrew: Homebrew, id: string, data: UnknownRecord): Homebrew {
  const current = homebrew.entries[id];
  if (!current) return homebrew;
  const entry: HomebrewEntry = { ...data, id, kind: current.kind, name: String(data.name ?? current.name) };
  return { ...homebrew, entries: { ...homebrew.entries, [id]: entry } };
}

// The store without an entry, its placement or its enabled targets.
export function deleteHomebrewEntry(homebrew: Homebrew, id: string): Homebrew {
  if (!homebrew.entries[id]) return homebrew;
  return {
    ...homebrew,
    entries: withoutKey(homebrew.entries, id),
    placement: withoutKey(homebrew.placement, id),
    enabled: withoutKey(homebrew.enabled, id),
  };
}

// ─── FOLDERS AND MOVING ───

// Whether `folderId` is `ancestorId` or sits inside it.
function isFolderWithin(homebrew: Homebrew, folderId: string, ancestorId: string): boolean {
  for (let id: string | null | undefined = folderId; id; id = homebrew.folders[id]?.parentId) {
    if (id === ancestorId) return true;
  }
  return false;
}

// Whether a node can move into a folder (null for the top level): not where it already
// is, and a folder never into itself or anything inside it.
export function canMoveHomebrewNode(homebrew: Homebrew, key: string, targetId: string | null): boolean {
  if (targetId && !homebrew.folders[targetId]) return false;
  if (getHomebrewParentId(homebrew, key) === targetId) return false;
  return !(homebrew.folders[key] && targetId && isFolderWithin(homebrew, targetId, key));
}

// The store with a file or folder moved into a folder, or to the top level (null).
export function moveHomebrewNode(homebrew: Homebrew, key: string, targetId: string | null): Homebrew {
  if (!canMoveHomebrewNode(homebrew, key, targetId)) return homebrew;
  const folder = homebrew.folders[key];
  if (folder) return { ...homebrew, folders: { ...homebrew.folders, [key]: { ...folder, parentId: targetId } } };
  return {
    ...homebrew,
    placement: targetId ? { ...homebrew.placement, [key]: targetId } : withoutKey(homebrew.placement, key),
  };
}

// The store with a new folder, inside another when `parentId` names one.
export function createHomebrewFolder(
  homebrew: Homebrew,
  id: string,
  name: string,
  parentId: string | null = null,
): Homebrew {
  return { ...homebrew, folders: { ...homebrew.folders, [id]: { id, name, parentId } } };
}

// The store with a folder renamed.
export function renameHomebrewFolder(homebrew: Homebrew, id: string, name: string): Homebrew {
  const folder = homebrew.folders[id];
  if (!folder) return homebrew;
  return { ...homebrew, folders: { ...homebrew.folders, [id]: { ...folder, name } } };
}

// The store without a folder. Its files and folders move up into the one it sat in:
// deleting a folder never deletes homebrew.
export function deleteHomebrewFolder(homebrew: Homebrew, id: string): Homebrew {
  const doomed = homebrew.folders[id];
  if (!doomed) return homebrew;
  const parentId = doomed.parentId ?? null;
  const folders = Object.fromEntries(
    Object.entries(withoutKey(homebrew.folders, id)).map(([key, folder]) => [
      key,
      folder.parentId === id ? { ...folder, parentId } : folder,
    ]),
  );
  const placement = Object.fromEntries(
    Object.entries(homebrew.placement).flatMap(([key, folderId]) => {
      if (folderId !== id) return [[key, folderId]];
      return parentId ? [[key, parentId]] : [];
    }),
  );
  return { ...homebrew, folders, placement, enabled: withoutKey(homebrew.enabled, id) };
}

// ─── THE TREE ───

function compareByName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
}

function groupByParent<T>(nodes: T[], getParentId: (node: T) => string | null): Map<string | null, T[]> {
  const groups = new Map<string | null, T[]>();
  nodes.forEach(node => {
    const parentId = getParentId(node);
    groups.set(parentId, [...(groups.get(parentId) ?? []), node]);
  });
  return groups;
}

// The tree as rows, top to bottom: folders then files, each by name, with what a
// closed folder holds left out. A folder counts every file inside it, however deep.
export function getHomebrewTreeRows(
  homebrew: Homebrew,
  files: HomebrewFile[],
  openFolders: OpenFolders,
): HomebrewTreeRow[] {
  const childFolders = groupByParent(Object.values(homebrew.folders), folder => folder.parentId ?? null);
  const childFiles = groupByParent(files, file => getHomebrewParentId(homebrew, file.key));
  const countFilesIn = (id: string): number =>
    (childFiles.get(id)?.length ?? 0) +
    (childFolders.get(id) ?? []).reduce((sum, folder) => sum + countFilesIn(folder.id), 0);

  const rows: HomebrewTreeRow[] = [];
  const addLevel = (parentId: string | null, depth: number) => {
    [...(childFolders.get(parentId) ?? [])].sort(compareByName).forEach(folder => {
      const isOpen = !!openFolders[folder.id];
      rows.push({ type: 'folder', key: folder.id, folder, depth, fileCount: countFilesIn(folder.id), isOpen });
      if (isOpen) addLevel(folder.id, depth + 1);
    });
    [...(childFiles.get(parentId) ?? [])].sort(compareByName).forEach(file => {
      rows.push({ type: 'file', key: file.key, file, depth });
    });
  };
  addLevel(null, 0);
  return rows;
}

// Every place a node could move to, as the folder tree reads, the top level (null) first.
export function getHomebrewMoveTargets(
  homebrew: Homebrew,
  key: string,
): { id: string | null; name: string; depth: number }[] {
  const allOpen = Object.fromEntries(Object.keys(homebrew.folders).map(id => [id, true]));
  const folders = getHomebrewTreeRows(homebrew, [], allOpen).flatMap(row =>
    row.type === 'folder' ? [{ id: row.key as string | null, name: row.folder.name, depth: row.depth + 1 }] : [],
  );
  return [{ id: null, name: 'Top level', depth: 0 }, ...folders].filter(target =>
    canMoveHomebrewNode(homebrew, key, target.id),
  );
}

// ─── WHO IT IS ENABLED FOR ───

export type HomebrewAccessLabel = { text: string; isCampaign: boolean; isInherited: boolean };

// Who a tree row is enabled for, itself or through a folder: campaigns, then characters.
export function getHomebrewAccessSummary(
  state: Pick<AppState, 'homebrew' | 'campaigns' | 'party' | 'characters'>,
  key: string,
): HomebrewAccessLabel[] {
  const effective = getHomebrewEffectiveAccess(state.homebrew, key);
  const labels: HomebrewAccessLabel[] = [];
  effective.campaigns.forEach((via, code) => {
    if (!state.campaigns[code]) return;
    labels.push({ text: getCampaignDisplayName(state, code), isCampaign: true, isInherited: via !== key });
  });
  effective.characters.forEach((via, id) => {
    if (!state.characters[id]) return;
    labels.push({ text: state.characters[id].character.name, isCampaign: false, isInherited: via !== key });
  });
  return labels;
}

// One line of the "Enabled for" panel. An inherited one is ticked by a folder above,
// so it is locked here.
export type HomebrewAccessTarget = {
  id: string;
  name: string;
  detail: string;
  isEnabled: boolean;
  isInherited: boolean;
};

// The campaigns and characters a node can be enabled for, and where each stands.
export function getHomebrewAccessTargets(
  state: AppState,
  key: string,
  defaultItemIds: ReadonlySet<string>,
): { campaigns: HomebrewAccessTarget[]; characters: HomebrewAccessTarget[] } {
  const own = getHomebrewAccess(state.homebrew, key);
  const effective = getHomebrewEffectiveAccess(state.homebrew, key);
  const toTarget = (list: 'campaigns' | 'characters', id: string, name: string, detail: string) => {
    const via = effective[list].get(id);
    const isOwn = own[list].includes(id);
    const isInherited = !!via && via !== key && !isOwn;
    return {
      id,
      name,
      detail: isInherited ? `via ${state.homebrew.folders[via]?.name ?? 'a folder'}` : detail,
      isEnabled: isOwn || isInherited,
      isInherited,
    };
  };

  return {
    campaigns: getCampaignList(state.campaigns).map(c => {
      let detail = c.role === 'gm' ? 'Game Master' : (state.characters[c.characterId ?? '']?.character.name ?? '');
      if (c.role !== 'gm' && !getCampaignSettings(state, c.code).homebrew.allowPlayerHomebrew) {
        detail = 'GM allows no player homebrew';
      }
      return toTarget('campaigns', c.code, getCampaignDisplayName(state, c.code), detail);
    }),
    characters: getRosterCardSlots(state, defaultItemIds).map(slot =>
      toTarget('characters', slot.character.id, slot.character.name, ''),
    ),
  };
}
