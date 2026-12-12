// ─── homebrew.ts ───
// The account's homebrew store (the save file's `homebrew`), ported from the root
// homebrew.js. Custom items aren't stored here: they're collected from every
// character slot's `db` when the tree is drawn.
import { HOMEBREW_KINDS, type HomebrewKind } from './constants.ts';
import { asRecord, isObjectLike, type UnknownRecord } from './untyped.ts';

// One entry, saved in the shape its data file uses, plus its kind and name.
export type HomebrewEntry = UnknownRecord & { id: string; kind: HomebrewKind; name: string };

export type HomebrewFolder = { id: string; name: string; parentId: string | null };

// Which characters and campaigns a homebrew node (or folder) is enabled for.
export type HomebrewEnableTargets = { characters: string[]; campaigns: string[] };

export type Homebrew = {
  entries: Record<string, HomebrewEntry>;
  folders: Record<string, HomebrewFolder>;
  // Node key → the folder it sits in. A node with no placement is at the top level.
  placement: Record<string, string>;
  enabled: Record<string, HomebrewEnableTargets>;
};

// An empty homebrew store.
export function createBlankHomebrew(): Homebrew {
  return { entries: {}, folders: {}, placement: {}, enabled: {} };
}

// Object.values/entries as JS reads any non-null value (a string gives its characters),
// so a malformed save normalizes exactly as the root app does.
function valuesOf(raw: unknown): unknown[] {
  return raw == null ? [] : Object.values(raw as object);
}

function entriesOf(raw: unknown): [string, unknown][] {
  return raw == null ? [] : Object.entries(raw as object);
}

// Moves a folder whose parent is missing to the top level, and cuts a looping parent chain.
function repairFolderParents(folders: Record<string, HomebrewFolder>): void {
  Object.values(folders).forEach(folder => {
    if (folder.parentId && !folders[folder.parentId]) folder.parentId = null;
  });
  Object.values(folders).forEach(folder => {
    const seen = new Set([folder.id]);
    for (let parentId = folder.parentId; parentId; parentId = folders[parentId]?.parentId) {
      if (seen.has(parentId)) {
        folder.parentId = null;
        break;
      }
      seen.add(parentId);
    }
  });
}

// Makes whatever the save held (possibly nothing) safe to read: unknown kinds are
// dropped, folders repaired, and a placement naming a missing folder dropped.
export function normalizeHomebrew(raw: unknown): Homebrew {
  const homebrew = createBlankHomebrew();
  if (!raw || !isObjectLike(raw)) return homebrew;
  const fields = asRecord(raw);

  valuesOf(fields.entries ?? {}).forEach(value => {
    const entry = asRecord(value);
    if (!value || !entry.id || !HOMEBREW_KINDS.some(kind => kind.id === entry.kind)) return;
    homebrew.entries[entry.id as string] = { ...entry, name: String(entry.name ?? 'Untitled') } as HomebrewEntry;
  });

  valuesOf(fields.folders ?? {}).forEach(value => {
    const folder = asRecord(value);
    if (!value || !folder.id) return;
    homebrew.folders[folder.id as string] = {
      id: String(folder.id),
      name: String(folder.name ?? 'Folder'),
      parentId: (folder.parentId as string | null | undefined) ?? null,
    };
  });
  repairFolderParents(homebrew.folders);

  entriesOf(fields.placement ?? {}).forEach(([key, folderId]) => {
    if (homebrew.folders[folderId as string]) homebrew.placement[key] = folderId as string;
  });

  // Kept for any key: a custom item's `item:<id>` can't be checked against the roster here.
  entriesOf(fields.enabled ?? {}).forEach(([key, value]) => {
    const targets = asRecord(value);
    const characters = Array.isArray(targets.characters) ? targets.characters.map(String) : [];
    const campaigns = Array.isArray(targets.campaigns) ? targets.campaigns.map(String) : [];
    if (characters.length || campaigns.length) homebrew.enabled[key] = { characters, campaigns };
  });
  return homebrew;
}
