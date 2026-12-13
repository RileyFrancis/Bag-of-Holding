// ─── inventory-edits.ts ───
// The inventory's writes: the moves in core/inventory.ts applied to the working
// copy (committed and saved like any sheet edit), the held item and the grid on
// screen, custom items, and this device's inventory furniture (layout, Browse
// folders and sort), stored under the root app's keys and never in the save.
import AsyncStorage from '@react-native-async-storage/async-storage';

import { isSheetReadOnly } from '@/core/app-state.ts';
import { getEffectiveAbilityScore } from '@/core/effects.ts';
import { buildInventoryGrids, createCustomTemplateId, fitsInGrid, type TemplateMap } from '@/core/inventory-grid.ts';
import {
  addStackableUnits,
  addTemplateToFirstFreeSpot,
  addToStash,
  canDropInstance,
  canMoveIntoGrid,
  dropInstance,
  equipInstance,
  getGridSize,
  getPlacedContainers,
  placeNewInstance,
  removeInstances,
  removeStackableUnits,
  removeStashedInGrid,
  rotateInstanceInPlace,
  stashAllInGrid,
  stashInstance,
  unequipSlot,
  type EquipLayoutItem,
  type GridArea,
  type GridId,
  type Inventory,
} from '@/core/inventory.ts';
import {
  forgetItemFolder,
  normalizeFolderPrefs,
  parseItemSortPrefs,
  serializeItemSortPrefs,
  setItemFolder,
  type FolderPrefs,
  type ItemSortPrefs,
} from '@/core/item-browse.ts';
import { buildItemTemplate, type ItemForm } from '@/core/item-editor.ts';
import { getRotatedShape } from '@/core/shapes.ts';
import { isStackable } from '@/core/stacking.ts';
import { asRecord } from '@/core/untyped.ts';

import { useAppStore, type AppStore, type HeldItem, type InventoryPrefs } from './app-store';
import { applyWorkingCopyEdit, type WorkingCopy } from './character-edits';
import { getGameData, getItemTemplates } from './game-data';

// The root app's localStorage keys for the same furniture.
const LAYOUT_KEY = 'dnd_inventory_layout'; // 'list' or 'grid', a bare string
const FOLDERS_KEY = 'dnd_inventory_folders'; // JSON
const SORT_KEY = 'dnd_inventory_sort'; // JSON, or a bare mode id from older builds

// ─── PREFERENCES ───

// Reads this device's inventory layout, folders and sort into the store; run once at boot.
export async function loadInventoryPrefs(): Promise<void> {
  const read = async (key: string) => {
    try {
      return await AsyncStorage.getItem(key);
    } catch {
      return null; // unreadable furniture: the defaults stand
    }
  };
  const [layout, folders, sort] = await Promise.all([read(LAYOUT_KEY), read(FOLDERS_KEY), read(SORT_KEY)]);
  let storedFolders: unknown = null;
  try {
    storedFolders = JSON.parse(folders ?? 'null');
  } catch {
    // A corrupt entry reads as a first run.
  }
  const prefs: InventoryPrefs = {
    isListLayout: layout === 'list',
    folders: normalizeFolderPrefs(storedFolders),
    sort: parseItemSortPrefs(sort),
  };
  useAppStore.setState({ inventoryPrefs: prefs });
  // Seeding or upgrading the folders is stored at once, so it runs only once.
  if (JSON.stringify(prefs.folders) !== folders) storeFolderPrefs(prefs.folders);
}

function storeFolderPrefs(prefs: FolderPrefs): void {
  void AsyncStorage.setItem(FOLDERS_KEY, JSON.stringify(prefs)).catch(() => {});
}

// Shows the inventory as a list or as the grid. A held item needs the grid, so it is let go.
export function setInventoryListLayout(isListLayout: boolean): void {
  const { inventoryPrefs } = useAppStore.getState();
  useAppStore.setState({ inventoryPrefs: { ...inventoryPrefs, isListLayout }, heldItem: null });
  void AsyncStorage.setItem(LAYOUT_KEY, isListLayout ? 'list' : 'grid').catch(() => {});
}

// Replaces the Browse folders and stores them.
export function setFolderPrefs(folders: FolderPrefs): void {
  const { inventoryPrefs } = useAppStore.getState();
  useAppStore.setState({ inventoryPrefs: { ...inventoryPrefs, folders } });
  storeFolderPrefs(folders);
}

// Replaces the Browse sort and stores it.
export function setItemSortPrefs(sort: ItemSortPrefs): void {
  const { inventoryPrefs } = useAppStore.getState();
  useAppStore.setState({ inventoryPrefs: { ...inventoryPrefs, sort } });
  void AsyncStorage.setItem(SORT_KEY, serializeItemSortPrefs(sort)).catch(() => {});
}

// ─── READING ───

// The Strength the pack is sized by: the score with tags applied, not the typed base.
export function getCarryingStrength(state: Pick<AppStore, 'character'>): number {
  return getEffectiveAbilityScore(state.character, getGameData(), 'str');
}

// The grid on screen, falling back to the main inventory when its container is gone.
export function getOpenGridId(state: Pick<AppStore, 'inventoryGridId' | 'instances' | 'db'>): GridId {
  const id = state.inventoryGridId;
  if (!id) return null;
  const isOpen = getPlacedContainers(state.instances, getItemTemplates(state.db)).some(inst => inst.id === id);
  return isOpen ? id : null;
}

// A grid's occupancy, built from the instances the way every fit test reads it.
export function getGridArea(state: Pick<AppStore, 'character' | 'instances' | 'db'>, gridId: GridId): GridArea {
  const templates = getItemTemplates(state.db);
  const grids = buildInventoryGrids(state.instances, templates, getCarryingStrength(state));
  const grid = gridId ? (grids.containerGrids[gridId] ?? []) : grids.grid;
  const { cols } = getGridSize(state.instances, templates, gridId, grid.length, grid[0]?.length ?? 0);
  return { grid, cols };
}

function getState(): AppStore {
  return useAppStore.getState();
}

function canEdit(): boolean {
  return !isSheetReadOnly(getState());
}

// Applies an inventory move to the working copy; returns whether anything changed.
function applyInventoryEdit(edit: (inventory: Inventory, templates: TemplateMap) => Inventory | null): boolean {
  return applyWorkingCopyEdit(copy =>
    edit({ instances: copy.instances, equipped: copy.equipped }, getItemTemplates(copy.db)),
  );
}

// ─── THE GRID ON SCREEN ───

// Opens a grid: the main inventory (null) or a placed container's interior. A held
// container is let go on the way into a container, since one never goes in another.
export function openInventoryGrid(gridId: GridId): void {
  const state = getState();
  const held = state.heldItem;
  const templates = getItemTemplates(state.db);
  const keepsHeld = !held || gridId === null || !templates[held.templateId]?.container;
  useAppStore.setState({ inventoryGridId: gridId, heldItem: keepsHeld ? held : null });
}

// Writes back what a rebuild for the current Strength unplaced: the grid can shrink
// under its items, and one left off the edge would be weighed out of sight. Runs
// from the inventory screen, so a Strength box passing through 0 ejects nothing.
export function settleInventoryGrid(): void {
  const state = getState();
  if (!canEdit()) return;
  const rebuilt = buildInventoryGrids(state.instances, getItemTemplates(state.db), getCarryingStrength(state));
  if (rebuilt.unplacedIds.length) applyWorkingCopyEdit(() => ({ instances: rebuilt.instances }));
}

// ─── HOLDING AND PLACING ───

// Picks up a new copy of a template to place by tapping a spot. A family header
// is a choice of items, never one, so it can't be held.
export function holdTemplate(templateId: string): boolean {
  const template = getItemTemplates(getState().db)[templateId];
  if (!canEdit() || !template || template.abstract) return false;
  useAppStore.setState({ heldItem: { templateId, instanceId: null, rotation: 0 } });
  return true;
}

// Picks up an owned instance to move it by tapping a spot.
export function holdInstance(instanceId: string): boolean {
  const instance = getState().instances[instanceId];
  if (!canEdit() || !instance) return false;
  useAppStore.setState({
    heldItem: { templateId: instance.templateId, instanceId, rotation: instance.rotation ?? 0 },
  });
  return true;
}

// Turns the held item a quarter clockwise.
export function rotateHeldItem(): void {
  const held = getState().heldItem;
  if (held) useAppStore.setState({ heldItem: { ...held, rotation: (held.rotation + 1) % 4 } });
}

// Puts the held item away without placing it.
export function releaseHeldItem(): void {
  useAppStore.setState({ heldItem: null });
}

// The held item's spot for a tap on (row, col): the shape's top-left cell, pulled
// back inside the grid when it would hang off the right or bottom edge.
export function getHeldItemSpot(
  state: Pick<AppStore, 'db'>,
  held: HeldItem,
  area: GridArea,
  row: number,
  col: number,
): { row: number; col: number } {
  const template = getItemTemplates(state.db)[held.templateId];
  if (!template) return { row, col };
  const shape = getRotatedShape(template.shape, held.rotation);
  return {
    row: Math.max(0, Math.min(row, area.grid.length - shape.length)),
    col: Math.max(0, Math.min(col, area.cols - shape[0].length)),
  };
}

// Whether the held item could be put down at (row, col) of the open grid.
export function canPlaceHeldItem(state: AppStore, held: HeldItem, row: number, col: number): boolean {
  const templates = getItemTemplates(state.db);
  const template = templates[held.templateId];
  if (!template) return false;
  const gridId = getOpenGridId(state);
  const area = getGridArea(state, gridId);
  if (held.instanceId) {
    const instance = state.instances[held.instanceId];
    if (!instance || !canMoveIntoGrid(instance, templates, gridId)) return false;
    return canDropInstance(state, templates, area, held.instanceId, held.rotation, row, col);
  }
  return fitsInGrid(area.grid, area.cols, getRotatedShape(template.shape, held.rotation), row, col);
}

// Puts the held item down at (row, col) of the open grid; a stack of a new item
// holds `count`. A moved item is let go once it lands; a new non-stacking item
// stays held, for dropping several in a row. Returns whether it landed.
export function placeHeldItem(row: number, col: number, count = 1): boolean {
  const state = getState();
  const held = state.heldItem;
  if (!held || !canEdit() || !canPlaceHeldItem(state, held, row, col)) return false;
  const gridId = getOpenGridId(state);
  const area = getGridArea(state, gridId);
  const isPlaced = applyInventoryEdit((inventory, templates) =>
    held.instanceId
      ? dropInstance(inventory, templates, area, gridId, held.instanceId, held.rotation, row, col)
      : placeNewInstance(inventory, held.templateId, held.rotation, row, col, count, gridId).inventory,
  );
  if (isPlaced && (held.instanceId || isStackable(getItemTemplates(state.db)[held.templateId]))) releaseHeldItem();
  return isPlaced;
}

// Drops a dragged instance at (row, col) of the open grid, turned to `rotation`.
export function dropDraggedInstance(instanceId: string, rotation: number, row: number, col: number): boolean {
  const state = getState();
  const gridId = getOpenGridId(state);
  const area = getGridArea(state, gridId);
  return applyInventoryEdit((inventory, templates) =>
    dropInstance(inventory, templates, area, gridId, instanceId, rotation, row, col),
  );
}

// ─── ADDING ───

// The list layout's add: a copy (or a stack of `count`) in the first free spot of
// the open grid, else its Needs Placement list. Returns the new instance's id.
export function addTemplateToOpenGrid(templateId: string, count = 1): string | null {
  const state = getState();
  const template = getItemTemplates(state.db)[templateId];
  if (!canEdit() || !template || template.abstract) return null;
  const gridId = getOpenGridId(state);
  const area = getGridArea(state, gridId);
  let id: string | null = null;
  applyInventoryEdit(inventory => {
    const added = addTemplateToFirstFreeSpot(inventory, template, count, area, gridId);
    id = added.id;
    return added.inventory;
  });
  return id;
}

// Adds an unplaced copy of a template to the open grid's Needs Placement list.
export function addTemplateToStash(templateId: string): boolean {
  const state = getState();
  const template = getItemTemplates(state.db)[templateId];
  if (!canEdit() || !template || template.abstract) return false;
  return applyInventoryEdit(inventory => addToStash(inventory, templateId, getOpenGridId(state)).inventory);
}

// ─── ONE INSTANCE ───

// Turns a placed instance where it lies, if it still fits. Returns whether it turned.
export function rotateInstance(instanceId: string): boolean {
  const state = getState();
  const instance = state.instances[instanceId];
  if (!instance) return false;
  const area = getGridArea(state, instance.containerId ?? null);
  return applyInventoryEdit((inventory, templates) => rotateInstanceInPlace(inventory, templates, area, instanceId));
}

// Takes an instance off its grid into Needs Placement, unequipping it.
export function stashOneInstance(instanceId: string): void {
  applyInventoryEdit(inventory => stashInstance(inventory, instanceId));
}

// Deletes an instance (a container with its contents).
export function removeOneInstance(instanceId: string): void {
  const held = getState().heldItem;
  if (held?.instanceId === instanceId) releaseHeldItem();
  applyInventoryEdit((inventory, templates) => removeInstances(inventory, templates, [instanceId]));
}

// Equips an instance in a slot, moving it out of any other.
export function equipOneInstance(instanceId: string, slotId: string): void {
  applyInventoryEdit(inventory => equipInstance(inventory, instanceId, slotId));
}

// Empties an equip slot.
export function unequipOneSlot(slotId: string): void {
  applyInventoryEdit(inventory => unequipSlot(inventory, slotId));
}

// ─── THE OPEN GRID ───

// Takes everything placed on the open grid into its Needs Placement list.
export function stashOpenGrid(): void {
  const gridId = getOpenGridId(getState());
  applyInventoryEdit(inventory => stashAllInGrid(inventory, gridId));
}

// Deletes everything in the open grid's Needs Placement list.
export function removeOpenGridStash(): void {
  const gridId = getOpenGridId(getState());
  applyInventoryEdit((inventory, templates) => removeStashedInGrid(inventory, templates, gridId));
}

// ─── COINS ───

// Adds coins (or any stackable item), topping up part-filled stacks first.
export function addCoins(templateId: string, count: number): void {
  applyInventoryEdit((inventory, templates) => addStackableUnits(inventory, templates, templateId, count));
}

// Removes coins, emptying the smallest stacks first.
export function removeCoins(templateId: string, count: number): void {
  applyInventoryEdit(inventory => removeStackableUnits(inventory, templateId, count));
}

// ─── EQUIP LAYOUT ───

// Replaces the character's equip slot layout; it is saved with the character.
export function setEquipLayout(layout: EquipLayoutItem[]): void {
  applyWorkingCopyEdit(() => ({ equipLayout: layout }));
}

// ─── CUSTOM ITEMS ───

// Whether a template is one of this character's own custom items, so it may be
// edited or deleted; built-in items and homebrew are not.
export function isCustomTemplate(db: WorkingCopy['db'], templateId: string): boolean {
  const template = db[templateId];
  return !!template && !asRecord(template)._homebrew;
}

// Saves the item form as a custom template (a new one when `templateId` is null)
// and files it. Returns its id, or why it can't be saved.
export function saveCustomItem(
  form: ItemForm,
  templateId: string | null,
  folderId: string | null,
): { id: string } | { error: string } {
  if (!canEdit()) return { error: 'This sheet is read-only.' };
  const id = templateId ?? createCustomTemplateId();
  const built = buildItemTemplate(form, id);
  if ('error' in built) return built;
  applyWorkingCopyEdit(copy => ({ db: { ...copy.db, [id]: built.template } }));
  setFolderPrefs(setItemFolder(getState().inventoryPrefs.folders, id, folderId));
  return { id };
}

// Deletes a custom template and every copy of it carried.
export function deleteCustomItem(templateId: string): void {
  const state = getState();
  if (!isCustomTemplate(state.db, templateId)) return;
  if (state.heldItem?.templateId === templateId) releaseHeldItem();
  applyWorkingCopyEdit(copy => {
    const db = { ...copy.db };
    delete db[templateId];
    const ids = Object.values(copy.instances)
      .filter(inst => inst.templateId === templateId)
      .map(inst => inst.id);
    const inventory = removeInstances(
      { instances: copy.instances, equipped: copy.equipped },
      getItemTemplates(copy.db),
      ids,
    );
    return { db, ...(inventory ?? {}) };
  });
  setFolderPrefs(forgetItemFolder(getState().inventoryPrefs.folders, templateId));
}
