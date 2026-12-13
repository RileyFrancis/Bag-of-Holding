// ─── item-browse.ts ───
// The Browse list: its search, rarity and tag filters, variant families, sort
// order and folders. Ported from the root render-sidebar.js, item-sort.js and
// folders.js. Folders and sort are device furniture with their own storage keys,
// never in the save: they organise the catalogue, not the character.
//
// A variant is never a top-level entry: it is listed inside its base's family,
// which opens only on a tap of the base's card. A folder never owns items:
// `assign` holds only hand-filed overrides, and an item with none files itself
// into the default folder its type matches (DEFAULT_FOLDER_MATCH_ORDER).
import { RARITY_ORDER } from './constants.ts';
import type { TemplateMap } from './inventory-grid.ts';
import type { ItemTemplate } from './item-types.ts';
import { getCurrentTemplateId } from './legacy-item-ids.ts';
import { getShapeWeight } from './shapes.ts';
import { getItemUnitWeight, isStackable } from './stacking.ts';
import { asRecord } from './untyped.ts';

export const UNFILED_ID = '__unfiled'; // the "keep out of every folder" override, and Unfiled's group id
const UNFILED_NAME = 'Unfiled';

// Which generation of DEFAULT_FOLDERS a device's folders were laid out from:
// 1 = Weapons / Armor / Currency / Gear, 2 = sorted by what an item is,
// 3 = adds Food & Drink. Changing the defaults means bumping this and teaching
// upgradeFolderLayout() the step.
export const FOLDER_LAYOUT_VERSION = 3;

// The layout-1 default names, by id: the upgrade renames a folder only while it
// still has this name (a folder the user renamed is theirs).
const V1_DEFAULT_NAMES: Record<string, string> = {
  folder_weapons: 'Weapons',
  folder_armor: 'Armor',
  folder_currency: 'Currency',
  folder_gear: 'Gear',
  folder_magic: 'Magic Items',
};

// Worn things that aren't armor, and small worn things, by name, since the data's
// tags don't say where an item is worn. Rings go by their `ring` tag.
const APPAREL_NAME =
  /\b(cloak|cape|mantle|robes?|boots|slippers|gloves|gauntlets|bracers|belt|girdle|hat|helm|cap|circlet|headband|goggles|lenses|eyes of|wraps|vestments|clothes|garb|sandals)\b/i;
const JEWELRY_NAME =
  /\b(amulet|necklace|brooch|periapt|medallion|scarab|talisman|pendant|ioun stone|stone of good luck)\b/i;

type DefaultFolder = { id: string; name: string; match: (template: ItemTemplate) => boolean };

// Tags are free-form, so match on whole words: "martial melee weapon" is a weapon.
function hasTagWord(template: ItemTemplate, word: string): boolean {
  return (template.tags ?? []).some(tag => String(tag).toLowerCase().split(/\s+/).includes(word));
}

// The default folders, in display order. The last two split what is left (Gear
// takes anything mundane and containers, Wondrous anything magic), so every item
// has a default folder while they stand.
const DEFAULT_FOLDERS: readonly DefaultFolder[] = [
  {
    id: 'folder_weapons',
    name: 'Weapons & Ammunition',
    match: t => hasTagWord(t, 'weapon') || hasTagWord(t, 'ammunition'),
  },
  { id: 'folder_armor', name: 'Armor & Shields', match: t => hasTagWord(t, 'armor') || hasTagWord(t, 'shield') },
  { id: 'folder_apparel', name: 'Apparel', match: t => APPAREL_NAME.test(t.name) },
  { id: 'folder_jewelry', name: 'Jewelry', match: t => hasTagWord(t, 'ring') || JEWELRY_NAME.test(t.name) },
  {
    id: 'folder_implements',
    name: 'Rods, Staffs & Wands',
    match: t => hasTagWord(t, 'rod') || hasTagWord(t, 'staff') || hasTagWord(t, 'wand'),
  },
  {
    id: 'folder_consumables',
    name: 'Consumables',
    match: t => !!t.consumable || hasTagWord(t, 'potion') || hasTagWord(t, 'scroll'),
  },
  { id: 'folder_food', name: 'Food & Drink', match: t => hasTagWord(t, 'food') || hasTagWord(t, 'drink') },
  { id: 'folder_wondrous', name: 'Wondrous Items', match: t => hasTagWord(t, 'magic') },
  { id: 'folder_tools', name: 'Tools & Instruments', match: t => hasTagWord(t, 'tool') || hasTagWord(t, 'instrument') },
  {
    id: 'folder_gear',
    name: 'Gear & Containers',
    match: t => !!t.container || hasTagWord(t, 'container') || !hasTagWord(t, 'magic'),
  },
  {
    id: 'folder_currency',
    name: 'Coins & Treasure',
    match: t => hasTagWord(t, 'currency') || hasTagWord(t, 'valuable') || hasTagWord(t, 'trade'),
  },
  { id: 'folder_artifacts', name: 'Artifacts', match: t => t.rarity === 'artifact' },
];

// The order the rules are tried in: an artifact is an Artifact before a weapon,
// coins and gems are Treasure whatever their other tags, a Necklace of Fireballs
// is jewelry before a consumable.
const DEFAULT_FOLDER_MATCH_ORDER = [
  'folder_artifacts',
  'folder_currency',
  'folder_food',
  'folder_weapons',
  'folder_armor',
  'folder_implements',
  'folder_tools',
  'folder_apparel',
  'folder_jewelry',
  'folder_consumables',
  'folder_gear',
  'folder_wondrous',
];

// ─── FILTERS AND FAMILIES ───

export type BrowseFilter = { search: string; rarity: string; tag: string };

// The filter in effect, or null when nothing narrows the list.
export function getActiveBrowseFilter(filter: BrowseFilter): BrowseFilter | null {
  const search = filter.search.trim().toLowerCase();
  return search || filter.rarity || filter.tag ? { ...filter, search } : null;
}

// Whether one template matches the filter on its own: name or description, rarity, tag.
export function doesItemPassFilter(template: ItemTemplate, filter: BrowseFilter | null): boolean {
  if (!filter) return true;
  const { search, rarity, tag } = filter;
  if (
    search &&
    !template.name.toLowerCase().includes(search) &&
    !(template.description ?? '').toLowerCase().includes(search)
  ) {
    return false;
  }
  if (rarity && template.rarity !== rarity) return false;
  if (tag && !template.tags.includes(tag)) return false;
  return true;
}

// Whether a template or anything in its family matches, so a search for
// "Longsword +2" finds it inside Weapon, +1, +2, or +3.
export function doesFamilyPassFilter(
  template: ItemTemplate,
  templates: TemplateMap,
  filter: BrowseFilter | null,
): boolean {
  return (
    doesItemPassFilter(template, filter) ||
    !!template.variantIds?.some(id => templates[id] && doesFamilyPassFilter(templates[id], templates, filter))
  );
}

// Whether a family shows its members: opened by hand, or reached by the filter only
// inside it (one matching as a whole stays as the reader left it).
export function isFamilyOpen(
  template: ItemTemplate,
  templates: TemplateMap,
  filter: BrowseFilter | null,
  openFamilyIds: ReadonlySet<string>,
): boolean {
  if (openFamilyIds.has(template.id)) return true;
  return !!filter && !doesItemPassFilter(template, filter) && doesFamilyPassFilter(template, templates, filter);
}

// Every tag on any template, sorted, for the tag filter.
export function getAllItemTags(templates: TemplateMap): string[] {
  const tags = new Set<string>();
  Object.values(templates).forEach(t => t.tags.forEach(tag => tags.add(tag)));
  return [...tags].sort();
}

// ─── SORT ───

export type ItemSortId = 'rarity' | 'name' | 'weight';

export type ItemSortPrefs = { id: ItemSortId; reverse: boolean };

type ItemCompare = (a: ItemTemplate, b: ItemTemplate) => number;

// What a card claims to weigh, the same figure the Browse card prints.
function getItemSortWeight(template: ItemTemplate): number {
  return isStackable(template) ? getItemUnitWeight(template) : getShapeWeight(template.shape);
}

const ITEM_SORT_KEYS: Record<ItemSortId, ItemCompare> = {
  // Descending: an unknown rarity indexes -1 and falls to the bottom.
  rarity: (a, b) => RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity),
  name: (a, b) => a.name.localeCompare(b.name),
  weight: (a, b) => getItemSortWeight(a) - getItemSortWeight(b),
};

// The sort modes, the first the default. Each is a chain of keys so ties stay
// stable; reversing negates the whole chain. `dir` names both directions.
export const ITEM_SORTS: readonly { id: ItemSortId; label: string; keys: ItemSortId[]; dir: [string, string] }[] = [
  { id: 'rarity', label: 'Rarity', keys: ['rarity', 'name', 'weight'], dir: ['Best first', 'Worst first'] },
  { id: 'name', label: 'Name', keys: ['name', 'rarity', 'weight'], dir: ['A to Z', 'Z to A'] },
  { id: 'weight', label: 'Weight', keys: ['weight', 'rarity', 'name'], dir: ['Lightest first', 'Heaviest first'] },
];

// The stored sort as the root writes it: JSON `{ id, reverse }`, or a bare mode id.
export function parseItemSortPrefs(raw: string | null): ItemSortPrefs {
  const prefs: ItemSortPrefs = { id: ITEM_SORTS[0].id, reverse: false };
  if (!raw) return prefs;
  try {
    const data = asRecord(raw.startsWith('{') ? JSON.parse(raw) : { id: raw });
    const sort = ITEM_SORTS.find(s => s.id === data.id);
    return { id: sort ? sort.id : prefs.id, reverse: !!data.reverse };
  } catch {
    return prefs;
  }
}

// The sort as the root stores it.
export function serializeItemSortPrefs(prefs: ItemSortPrefs): string {
  return JSON.stringify({ id: prefs.id, reverse: prefs.reverse });
}

// The templates in the chosen order, as a new array.
export function sortItemTemplates(templates: readonly ItemTemplate[], prefs: ItemSortPrefs): ItemTemplate[] {
  const sort = ITEM_SORTS.find(s => s.id === prefs.id) ?? ITEM_SORTS[0];
  const chain = sort.keys.map(key => ITEM_SORT_KEYS[key]);
  const sign = prefs.reverse ? -1 : 1;
  return [...templates].sort((a, b) => {
    for (const compare of chain) {
      const d = compare(a, b);
      if (d !== 0) return d * sign;
    }
    return 0;
  });
}

// ─── FOLDERS ───

export type Folder = { id: string; name: string };

export type FolderPrefs = {
  folders: Folder[];
  // templateId → folder id, or UNFILED_ID: only hand-filed overrides.
  assign: Record<string, string>;
  collapsed: Record<string, true>;
  // Whether the defaults have been laid down: stored, so deleting them all sticks.
  seeded: boolean;
  layout: number;
};

function getFolder(prefs: FolderPrefs, id: string | null): Folder | null {
  return prefs.folders.find(f => f.id === id) ?? null;
}

// Adds any default folder not already there by id or by name.
function addMissingDefaultFolders(folders: Folder[]): Folder[] {
  const next = [...folders];
  const takenNames = new Set(folders.map(f => f.name.toLowerCase()));
  DEFAULT_FOLDERS.forEach(def => {
    if (next.some(f => f.id === def.id) || takenNames.has(def.name.toLowerCase())) return;
    next.push({ id: def.id, name: def.name });
  });
  return next;
}

// Layout 1 to 2 (and 3's folder with it): untouched folders take their new names,
// an unused Magic Items goes, the new folders are added, and the defaults move
// ahead of the user's own in display order.
function upgradeFolderLayoutToV2(prefs: FolderPrefs): FolderPrefs {
  let folders = prefs.folders.map(f => ({ ...f }));
  const collapsed = { ...prefs.collapsed };
  const magic = folders.find(f => f.id === 'folder_magic');
  const isMagicUsed = Object.values(prefs.assign).includes('folder_magic');
  if (magic && magic.name === V1_DEFAULT_NAMES.folder_magic && !isMagicUsed) {
    folders = folders.filter(f => f.id !== 'folder_magic');
    delete collapsed.folder_magic;
  }
  folders.forEach(f => {
    const def = DEFAULT_FOLDERS.find(d => d.id === f.id);
    if (def && f.name === V1_DEFAULT_NAMES[f.id]) f.name = def.name;
  });
  folders = addMissingDefaultFolders(folders);
  const getRank = (id: string) => {
    const i = DEFAULT_FOLDERS.findIndex(d => d.id === id);
    return i === -1 ? DEFAULT_FOLDERS.length : i;
  };
  folders = folders
    .map((f, i) => ({ f, i }))
    .sort((a, b) => getRank(a.f.id) - getRank(b.f.id) || a.i - b.i)
    .map(x => x.f);
  return { ...prefs, folders, collapsed };
}

// Adds one default folder (unless it, or a folder of its name, exists) after `afterId`.
function addDefaultFolderAfter(folders: Folder[], id: string, afterId: string): Folder[] {
  const def = DEFAULT_FOLDERS.find(d => d.id === id);
  if (!def || folders.some(f => f.id === id || f.name.toLowerCase() === def.name.toLowerCase())) return folders;
  const at = folders.findIndex(f => f.id === afterId);
  const next = [...folders];
  next.splice(at === -1 ? next.length : at + 1, 0, { id: def.id, name: def.name });
  return next;
}

// Brings an older device's folders up to FOLDER_LAYOUT_VERSION, once. A device with
// no folders at all chose a flat list and is left alone; each later step adds only
// the folders its version introduced, since a default the user deleted stays deleted.
function upgradeFolderLayout(prefs: FolderPrefs): FolderPrefs {
  if (prefs.layout >= FOLDER_LAYOUT_VERSION) return prefs;
  const upgraded = { ...prefs, layout: FOLDER_LAYOUT_VERSION };
  if (!prefs.folders.length) return upgraded;
  if (prefs.layout < 2) return upgradeFolderLayoutToV2(upgraded);
  return { ...upgraded, folders: addDefaultFolderAfter(prefs.folders, 'folder_food', 'folder_consumables') };
}

// Reads stored folder prefs (the root's `dnd_inventory_folders` JSON, already
// parsed), translating legacy template ids, then seeds the defaults on first run
// and upgrades an older layout.
export function normalizeFolderPrefs(raw: unknown): FolderPrefs {
  const data = raw && typeof raw === 'object' ? asRecord(raw) : null;
  let prefs: FolderPrefs = { folders: [], assign: {}, collapsed: {}, seeded: false, layout: FOLDER_LAYOUT_VERSION };
  if (data) {
    prefs = {
      folders: Array.isArray(data.folders)
        ? data.folders
            .map(asRecord)
            .filter(f => f.id && typeof f.name === 'string')
            .map(f => ({ id: String(f.id), name: f.name as string }))
        : [],
      assign: data.assign
        ? Object.fromEntries(
            Object.entries(asRecord(data.assign)).map(([id, folderId]) => [getCurrentTemplateId(id), String(folderId)]),
          )
        : {},
      collapsed: data.collapsed ? ({ ...asRecord(data.collapsed) } as Record<string, true>) : {},
      seeded: !!data.seeded,
      layout: Number(data.layout) || 1,
    };
  }
  if (!prefs.seeded) prefs = { ...prefs, seeded: true, folders: addMissingDefaultFolders(prefs.folders) };
  return upgradeFolderLayout(prefs);
}

// The explicit override for an item: a folder id, UNFILED_ID, or null when it
// has never been filed by hand (and so follows its default folder).
export function getExplicitFolderId(prefs: FolderPrefs, templateId: string): string | null {
  const id = prefs.assign[templateId];
  if (id === UNFILED_ID) return UNFILED_ID;
  return id && getFolder(prefs, id) ? id : null;
}

// Where an item files itself by type; null when that folder is gone (found by
// name too, since a deleted default can be re-created by hand).
export function getDefaultFolderId(prefs: FolderPrefs, template: ItemTemplate | undefined): string | null {
  if (!template) return null;
  const id = DEFAULT_FOLDER_MATCH_ORDER.find(fid => DEFAULT_FOLDERS.find(d => d.id === fid)?.match(template));
  const def = DEFAULT_FOLDERS.find(d => d.id === id);
  if (!def) return null;
  if (getFolder(prefs, def.id)) return def.id;
  return prefs.folders.find(f => f.name.toLowerCase() === def.name.toLowerCase())?.id ?? null;
}

// Where an item shows up: its override, else its default folder; null is Unfiled.
export function getItemFolderId(prefs: FolderPrefs, templates: TemplateMap, templateId: string): string | null {
  const explicit = getExplicitFolderId(prefs, templateId);
  if (explicit === UNFILED_ID) return null;
  return explicit ?? getDefaultFolderId(prefs, templates[templateId]);
}

// A folder id's name; Unfiled for UNFILED_ID or one that's gone.
export function getFolderName(prefs: FolderPrefs, id: string | null): string {
  if (id === UNFILED_ID) return UNFILED_NAME;
  return getFolder(prefs, id)?.name ?? UNFILED_NAME;
}

export type FolderGroup = { id: string; name: string; items: ItemTemplate[] };

// Already-filtered, already-sorted templates in display order: the folders in
// their own order, Unfiled last.
export function groupItemsByFolder(
  prefs: FolderPrefs,
  templates: TemplateMap,
  items: readonly ItemTemplate[],
): FolderGroup[] {
  const buckets = new Map<string, ItemTemplate[]>(prefs.folders.map(f => [f.id, []]));
  const unfiled: ItemTemplate[] = [];
  items.forEach(t => {
    const id = getItemFolderId(prefs, templates, t.id);
    (id ? (buckets.get(id) as ItemTemplate[]) : unfiled).push(t);
  });
  return [
    ...prefs.folders.map(f => ({ id: f.id, name: f.name, items: buckets.get(f.id) as ItemTemplate[] })),
    { id: UNFILED_ID, name: UNFILED_NAME, items: unfiled },
  ];
}

// Every top-level item a folder holds, ignoring the filters, for the delete prompt.
export function getFolderItemCount(prefs: FolderPrefs, templates: TemplateMap, folderId: string): number {
  return Object.values(templates).filter(t => !t.variantOf && getItemFolderId(prefs, templates, t.id) === folderId)
    .length;
}

// ─── FOLDER EDITS ───

// A new folder at the end; the prefs unchanged for a blank name.
export function createFolder(prefs: FolderPrefs, name: string): { prefs: FolderPrefs; id: string | null } {
  const clean = name.trim();
  if (!clean) return { prefs, id: null };
  let n = 1;
  while (prefs.folders.some(f => f.id === 'folder_' + n)) n++;
  const id = 'folder_' + n;
  return { prefs: { ...prefs, folders: [...prefs.folders, { id, name: clean }] }, id };
}

// Renames a folder; a blank name or unknown id changes nothing.
export function renameFolder(prefs: FolderPrefs, id: string, name: string): FolderPrefs {
  const clean = name.trim();
  if (!clean || !getFolder(prefs, id)) return prefs;
  return { ...prefs, folders: prefs.folders.map(f => (f.id === id ? { ...f, name: clean } : f)) };
}

// Deletes a folder. Its items are never deleted: dropping their overrides hands
// them back to their default folder (or Unfiled, if it was the one deleted).
export function deleteFolder(prefs: FolderPrefs, id: string): FolderPrefs {
  if (!getFolder(prefs, id)) return prefs;
  const collapsed = { ...prefs.collapsed };
  delete collapsed[id];
  return {
    ...prefs,
    folders: prefs.folders.filter(f => f.id !== id),
    assign: Object.fromEntries(Object.entries(prefs.assign).filter(([, folderId]) => folderId !== id)),
    collapsed,
  };
}

// Files an item: a folder id, UNFILED_ID to keep it out of every folder, or null
// to drop the override and let it follow its default folder again.
export function setItemFolder(prefs: FolderPrefs, templateId: string, folderId: string | null): FolderPrefs {
  const assign = { ...prefs.assign };
  if (folderId === UNFILED_ID) assign[templateId] = UNFILED_ID;
  else if (folderId && getFolder(prefs, folderId)) assign[templateId] = folderId;
  else delete assign[templateId];
  return { ...prefs, assign };
}

// Forgets a deleted template's override.
export function forgetItemFolder(prefs: FolderPrefs, templateId: string): FolderPrefs {
  if (!(templateId in prefs.assign)) return prefs;
  const assign = { ...prefs.assign };
  delete assign[templateId];
  return { ...prefs, assign };
}

// Opens or closes one folder (Unfiled included).
export function toggleFolderCollapsed(prefs: FolderPrefs, id: string): FolderPrefs {
  const collapsed = { ...prefs.collapsed };
  if (collapsed[id]) delete collapsed[id];
  else collapsed[id] = true;
  return { ...prefs, collapsed };
}

// Whether every real folder is closed; Unfiled is usually empty and unshown, so it doesn't count.
export function areAllFoldersCollapsed(prefs: FolderPrefs): boolean {
  return prefs.folders.length > 0 && prefs.folders.every(f => prefs.collapsed[f.id]);
}

// Opens or closes every folder, Unfiled included.
export function setAllFoldersCollapsed(prefs: FolderPrefs, isCollapsed: boolean): FolderPrefs {
  const collapsed: Record<string, true> = {};
  if (isCollapsed) {
    prefs.folders.forEach(f => {
      collapsed[f.id] = true;
    });
    collapsed[UNFILED_ID] = true;
  }
  return { ...prefs, collapsed };
}

// Hands every item back to its type's folder, re-creating any missing default
// first. Folders the user made are kept, though items leave them.
export function restoreDefaultFolders(prefs: FolderPrefs): FolderPrefs {
  return { ...prefs, folders: addMissingDefaultFolders(prefs.folders), assign: {} };
}

// ─── THE LIST ───

export type BrowseRow =
  | {
      kind: 'folder';
      key: string;
      id: string;
      name: string;
      count: number;
      isExpanded: boolean;
      // A search forces every folder open, so its header stops being a toggle.
      isLocked: boolean;
    }
  | {
      kind: 'item';
      key: string;
      template: ItemTemplate;
      // 0 top level, 1 inside a family, 2 inside a family's family.
      depth: number;
      // A card that only folds its family (the base itself leads the open family as a row of its own).
      hasVariants: boolean;
      isOpen: boolean;
      folderId: string | null;
    };

type BrowseContext = {
  templates: TemplateMap;
  filter: BrowseFilter | null;
  openFamilyIds: ReadonlySet<string>;
};

// A family's members beneath its card while open: the base first as a row of
// itself (an abstract header has none), then the members that match, nested.
function appendFamilyRows(
  rows: BrowseRow[],
  template: ItemTemplate,
  context: BrowseContext,
  folderId: string | null,
  depth: number,
): void {
  const { templates, filter, openFamilyIds } = context;
  if (!template.variantIds?.length || !isFamilyOpen(template, templates, filter, openFamilyIds)) return;
  const keyBase = `${folderId ?? ''}/${template.id}`;
  if (!template.abstract) {
    rows.push({ kind: 'item', key: `${keyBase}/self`, template, depth, hasVariants: false, isOpen: false, folderId });
  }
  const doesHeaderPass = doesItemPassFilter(template, filter);
  template.variantIds.forEach(id => {
    const variant = templates[id];
    if (!variant || (!doesHeaderPass && !doesFamilyPassFilter(variant, templates, filter))) return;
    rows.push(getItemRow(variant, context, folderId, depth, `${keyBase}/${id}`));
    appendFamilyRows(rows, variant, context, folderId, depth + 1);
  });
}

function getItemRow(
  template: ItemTemplate,
  context: BrowseContext,
  folderId: string | null,
  depth: number,
  key: string,
): BrowseRow {
  const hasVariants = !!template.variantIds?.length;
  const isOpen = hasVariants && isFamilyOpen(template, context.templates, context.filter, context.openFamilyIds);
  return { kind: 'item', key, template, depth, hasVariants, isOpen, folderId };
}

// The Browse list's rows: matching items in the chosen order, in folders when
// there are any, each open family's members beneath it.
export function getBrowseRows(
  templates: TemplateMap,
  filterInput: BrowseFilter,
  sortPrefs: ItemSortPrefs,
  folderPrefs: FolderPrefs,
  openFamilyIds: ReadonlySet<string>,
): BrowseRow[] {
  const filter = getActiveBrowseFilter(filterInput);
  const context: BrowseContext = { templates, filter, openFamilyIds };
  const items = sortItemTemplates(
    Object.values(templates).filter(t => !t.variantOf && doesFamilyPassFilter(t, templates, filter)),
    sortPrefs,
  );
  const rows: BrowseRow[] = [];
  const appendItem = (t: ItemTemplate, folderId: string | null) => {
    rows.push(getItemRow(t, context, folderId, 0, `${folderId ?? ''}/${t.id}`));
    appendFamilyRows(rows, t, context, folderId, 1);
  };

  if (!folderPrefs.folders.length) {
    items.forEach(t => appendItem(t, null));
    return rows;
  }
  const isSearching = !!filter?.search;
  groupItemsByFolder(folderPrefs, templates, items).forEach(group => {
    // Filtering hides an empty folder; unfiltered, empty folders stay as places to file into.
    if (!group.items.length && (filter || group.id === UNFILED_ID)) return;
    const isExpanded = isSearching || !folderPrefs.collapsed[group.id];
    rows.push({
      kind: 'folder',
      key: `folder:${group.id}`,
      id: group.id,
      name: group.name,
      count: group.items.length,
      isExpanded,
      isLocked: isSearching,
    });
    if (isExpanded) group.items.forEach(t => appendItem(t, group.id));
  });
  return rows;
}
