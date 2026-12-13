// ─── inventory.ts ───
// What a player does to their inventory: placing, moving, rotating, stacking,
// stashing and removing items, the coin purse, and equip slots. Ported from the
// root interaction-*.js, inventory-list.js, helpers.js (coins) and equipment.js.
// Pure: each move takes the instances and equipped slots and returns new ones,
// or null when nothing changes. Occupancy comes from buildInventoryGrids(), so the
// grid stays derived from the instances and can't drift from them.
import { COIN_DENOMS, createZeroCost, normalizeCost } from './cost.ts';
import {
  fitsInGrid,
  formatInstanceId,
  getContainerSize,
  getHighestInstanceNumber,
  isPlaced,
  type InstanceMap,
  type OccupancyGrid,
  type TemplateMap,
} from './inventory-grid.ts';
import type { CoinDenom, Cost, ItemInstance, ItemTemplate, Shape } from './item-types.ts';
import { getRotatedShape, getShapeDims, getShapeWeight } from './shapes.ts';
import { getItemStackSize, getItemUnitWeight, isStackable } from './stacking.ts';
import { asRecord } from './untyped.ts';

const GRID_FADE_ROWS = 4; // rows shown past the lowest placed item, fading out

// The instances and the equip slots that point at them: everything a move edits.
export type Inventory = {
  instances: InstanceMap;
  equipped: Record<string, string | null>;
};

// Which grid a move acts on: null is the main inventory, else a container instance's id.
export type GridId = string | null;

// A grid and its width (a grid with no rows has no first row to measure).
export type GridArea = { grid: OccupancyGrid; cols: number };

// ─── READING ───

// Whether an instance belongs to the given grid, placed or stashed.
export function isInGrid(instance: ItemInstance, gridId: GridId): boolean {
  return (instance.containerId ?? null) === gridId;
}

// The instances placed on a grid.
export function getPlacedInGrid(instances: InstanceMap, gridId: GridId): ItemInstance[] {
  return Object.values(instances).filter(inst => isInGrid(inst, gridId) && isPlaced(inst));
}

// The instances owned but not placed in a grid: its Needs Placement list.
export function getStashedInGrid(instances: InstanceMap, gridId: GridId): ItemInstance[] {
  return Object.values(instances).filter(inst => isInGrid(inst, gridId) && !isPlaced(inst));
}

// The containers placed in the main inventory, each with a tab to open its interior.
export function getPlacedContainers(instances: InstanceMap, templates: TemplateMap): ItemInstance[] {
  return Object.values(instances).filter(
    inst => templates[inst.templateId]?.container && isPlaced(inst) && !inst.containerId,
  );
}

// The instance's shape as it lies, turned by its rotation.
export function getInstanceShape(instance: ItemInstance, template: ItemTemplate): Shape {
  return getRotatedShape(template.shape, instance.rotation ?? 0);
}

// The id of the instance covering a cell, or null.
export function getInstanceAtCell(area: GridArea, row: number, col: number): string | null {
  if (col < 0 || col >= area.cols) return null;
  return area.grid[row]?.[col] ?? null;
}

// How many rows of the main grid to draw: four past the lowest placed item, never
// fewer than the unencumbered rows nor more than the grid has. Rows from
// `fadeFromRow` down fade out; nothing is placed there yet.
export function getMainGridVisibleRows(
  instances: InstanceMap,
  templates: TemplateMap,
  totalRows: number,
  normalRows: number,
): { visibleRows: number; fadeFromRow: number } {
  let lowest = normalRows;
  getPlacedInGrid(instances, null).forEach(inst => {
    const template = templates[inst.templateId];
    if (!template) return;
    lowest = Math.max(lowest, (inst.row as number) + getInstanceShape(inst, template).length);
  });
  return {
    visibleRows: Math.min(lowest + GRID_FADE_ROWS, totalRows),
    fadeFromRow: Math.min(lowest, totalRows),
  };
}

// ─── ADDING ───

// The id the next new instance gets ('inst_<n>', past every id in use).
export function getNextInstanceId(instances: InstanceMap): string {
  return formatInstanceId(getHighestInstanceNumber(instances) + 1);
}

// A new instance of a template at (row, col) of a grid, already fit-tested by the caller.
export function placeNewInstance(
  inventory: Inventory,
  templateId: string,
  rotation: number,
  row: number,
  col: number,
  stackCount: number,
  gridId: GridId,
): { inventory: Inventory; id: string } {
  const id = getNextInstanceId(inventory.instances);
  const instance: ItemInstance = { id, templateId, rotation, row, col, stackCount, containerId: gridId };
  return { inventory: { ...inventory, instances: { ...inventory.instances, [id]: instance } }, id };
}

// A new unplaced instance of a template in a grid's Needs Placement list.
export function addToStash(
  inventory: Inventory,
  templateId: string,
  gridId: GridId,
  stackCount = 1,
): { inventory: Inventory; id: string } {
  const id = getNextInstanceId(inventory.instances);
  const instance: ItemInstance = { id, templateId, rotation: 0, row: null, col: null, stackCount, containerId: gridId };
  return { inventory: { ...inventory, instances: { ...inventory.instances, [id]: instance } }, id };
}

// The first spot a template fits, scanning top to bottom so it fills the
// unencumbered rows first, upright before turned; null when nothing fits.
export function findFirstFreeSpot(
  area: GridArea,
  template: ItemTemplate,
): { rotation: number; row: number; col: number } | null {
  const shapes = [0, 1].map(rotation => ({ rotation, shape: getRotatedShape(template.shape, rotation) }));
  for (let row = 0; row < area.grid.length; row++) {
    for (let col = 0; col < area.cols; col++) {
      const fit = shapes.find(s => fitsInGrid(area.grid, area.cols, s.shape, row, col));
      if (fit) return { rotation: fit.rotation, row, col };
    }
  }
  return null;
}

// The list layout's stand-in for placing: a copy (or a stack of `count`) of a
// template in the first free spot of a grid, else that grid's Needs Placement list.
export function addTemplateToFirstFreeSpot(
  inventory: Inventory,
  template: ItemTemplate,
  count: number,
  area: GridArea,
  gridId: GridId,
): { inventory: Inventory; id: string; isPlaced: boolean } {
  const spot = findFirstFreeSpot(area, template);
  if (!spot) return { ...addToStash(inventory, template.id, gridId, count), isPlaced: false };
  return {
    ...placeNewInstance(inventory, template.id, spot.rotation, spot.row, spot.col, count, gridId),
    isPlaced: true,
  };
}

// ─── MOVING ───

// The stack a dragged stack would pour into at (row, col): another stack of the
// same item with room left. A stackable shape is one cell, so that cell is all of it.
export function getStackMergeTarget(
  inventory: Inventory,
  templates: TemplateMap,
  area: GridArea,
  instanceId: string,
  row: number,
  col: number,
): ItemInstance | null {
  const instance = inventory.instances[instanceId];
  const template = instance && templates[instance.templateId];
  if (!template || !isStackable(template)) return null;
  const targetId = getInstanceAtCell(area, row, col);
  if (!targetId || targetId === instanceId) return null;
  const target = inventory.instances[targetId];
  if (!target || target.templateId !== instance.templateId) return null;
  if ((target.stackCount ?? 1) >= getItemStackSize(template)) return null;
  return target;
}

// Whether a held instance could land at (row, col) turned to `rotation`: a free
// spot, or a stack of its own kind with room.
export function canDropInstance(
  inventory: Inventory,
  templates: TemplateMap,
  area: GridArea,
  instanceId: string,
  rotation: number,
  row: number,
  col: number,
): boolean {
  const instance = inventory.instances[instanceId];
  const template = instance && templates[instance.templateId];
  if (!template) return false;
  const shape = getRotatedShape(template.shape, rotation);
  return (
    fitsInGrid(area.grid, area.cols, shape, row, col, instanceId) ||
    !!getStackMergeTarget(inventory, templates, area, instanceId, row, col)
  );
}

// Drops a held instance at (row, col) of a grid, turned to `rotation`. Onto a
// stack of its own kind it tops that stack up, and whatever doesn't fit stays
// where it was; anywhere it fits it moves there. Null when it can't land.
export function dropInstance(
  inventory: Inventory,
  templates: TemplateMap,
  area: GridArea,
  gridId: GridId,
  instanceId: string,
  rotation: number,
  row: number,
  col: number,
): Inventory | null {
  const instance = inventory.instances[instanceId];
  const template = instance && templates[instance.templateId];
  if (!template) return null;

  const target = getStackMergeTarget(inventory, templates, area, instanceId, row, col);
  if (target) {
    const moved = Math.min(getItemStackSize(template) - (target.stackCount ?? 1), instance.stackCount ?? 1);
    const left = (instance.stackCount ?? 1) - moved;
    const instances = {
      ...inventory.instances,
      [target.id]: { ...target, stackCount: (target.stackCount ?? 1) + moved },
    };
    if (left > 0) {
      instances[instanceId] = { ...instance, stackCount: left };
      return { ...inventory, instances };
    }
    delete instances[instanceId];
    return { instances, equipped: getEquippedWithout(inventory.equipped, [instanceId]) };
  }

  const shape = getRotatedShape(template.shape, rotation);
  if (!fitsInGrid(area.grid, area.cols, shape, row, col, instanceId)) return null;
  return {
    ...inventory,
    instances: { ...inventory.instances, [instanceId]: { ...instance, row, col, rotation, containerId: gridId } },
  };
}

// Whether an instance may be moved into a grid. A container never goes inside
// another (its own contents would have no tab to be reached from).
export function canMoveIntoGrid(instance: ItemInstance, templates: TemplateMap, gridId: GridId): boolean {
  if (gridId === null) return true;
  return !templates[instance.templateId]?.container;
}

// Turns a placed instance a quarter clockwise where it lies, if it still fits; a
// stashed one just turns. Null when it can't.
export function rotateInstanceInPlace(
  inventory: Inventory,
  templates: TemplateMap,
  area: GridArea,
  instanceId: string,
): Inventory | null {
  const instance = inventory.instances[instanceId];
  const template = instance && templates[instance.templateId];
  if (!template) return null;
  const rotation = ((instance.rotation ?? 0) + 1) % 4;
  if (isPlaced(instance)) {
    const shape = getRotatedShape(template.shape, rotation);
    if (!fitsInGrid(area.grid, area.cols, shape, instance.row as number, instance.col as number, instanceId)) {
      return null;
    }
  }
  return { ...inventory, instances: { ...inventory.instances, [instanceId]: { ...instance, rotation } } };
}

// ─── STASH AND REMOVE ───

// Takes an instance off its grid into its Needs Placement list, unequipping it.
export function stashInstance(inventory: Inventory, instanceId: string): Inventory | null {
  const instance = inventory.instances[instanceId];
  if (!instance) return null;
  return {
    instances: { ...inventory.instances, [instanceId]: { ...instance, row: null, col: null } },
    equipped: getEquippedWithout(inventory.equipped, [instanceId]),
  };
}

// Takes everything placed on a grid into its Needs Placement list. Equipped
// items stay equipped, as in the root's Stash All.
export function stashAllInGrid(inventory: Inventory, gridId: GridId): Inventory | null {
  const placed = getPlacedInGrid(inventory.instances, gridId);
  if (!placed.length) return null;
  const instances = { ...inventory.instances };
  placed.forEach(inst => {
    instances[inst.id] = { ...inst, row: null, col: null };
  });
  return { ...inventory, instances };
}

// Every instance removing these takes with it: a container's contents go too.
function getRemovalIds(instances: InstanceMap, templates: TemplateMap, instanceIds: string[]): string[] {
  const ids = new Set(instanceIds.filter(id => instances[id]));
  [...ids].forEach(id => {
    if (!templates[instances[id].templateId]?.container) return;
    Object.values(instances).forEach(inst => {
      if (inst.containerId === id) ids.add(inst.id);
    });
  });
  return [...ids];
}

// Deletes instances, a container's contents with it, and clears any slot holding them.
export function removeInstances(inventory: Inventory, templates: TemplateMap, instanceIds: string[]): Inventory | null {
  const ids = getRemovalIds(inventory.instances, templates, instanceIds);
  if (!ids.length) return null;
  const instances = { ...inventory.instances };
  ids.forEach(id => delete instances[id]);
  return { instances, equipped: getEquippedWithout(inventory.equipped, ids) };
}

// Deletes everything in a grid's Needs Placement list.
export function removeStashedInGrid(inventory: Inventory, templates: TemplateMap, gridId: GridId): Inventory | null {
  return removeInstances(
    inventory,
    templates,
    getStashedInGrid(inventory.instances, gridId).map(inst => inst.id),
  );
}

// ─── COINS ───
// Coin templates are found by what they are, never by id, since a default item's
// id changes when its row is renamed: a coin is the `currency` item costing
// exactly one of its own denomination.

export type CoinCounts = Record<CoinDenom, number>;

// The template id of each coin denomination, or null where none is loaded.
export function getCoinTemplateIds(templates: TemplateMap): Record<CoinDenom, string | null> {
  const found: Record<CoinDenom, string | null> = { cp: null, sp: null, ep: null, gp: null, pp: null };
  Object.values(templates).forEach(template => {
    if (!template.tags?.includes('currency')) return;
    const cost = normalizeCost(template.cost);
    const denom = COIN_DENOMS.find(d => cost[d] === 1 && COIN_DENOMS.every(other => other === d || !cost[other]));
    if (denom && !found[denom]) found[denom] = template.id;
  });
  return found;
}

// Every coin carried, wherever it sits: placed, stashed or in a container.
export function getCoinCounts(instances: InstanceMap, templates: TemplateMap): CoinCounts {
  const counts: CoinCounts = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  const denomByTemplate = new Map<string, CoinDenom>();
  const coinIds = getCoinTemplateIds(templates);
  COIN_DENOMS.forEach(denom => {
    const id = coinIds[denom];
    if (id) denomByTemplate.set(id, denom);
  });
  Object.values(instances).forEach(inst => {
    const denom = denomByTemplate.get(inst.templateId);
    if (denom) counts[denom] += inst.stackCount ?? 1;
  });
  return counts;
}

// Adds units of a stackable item: part-filled stacks are topped up first (least
// full first), then new stacks go to the main Needs Placement list.
export function addStackableUnits(
  inventory: Inventory,
  templates: TemplateMap,
  templateId: string,
  count: number,
): Inventory | null {
  const template = templates[templateId];
  if (count <= 0 || !template) return null;
  const maxStack = getItemStackSize(template);
  const instances = { ...inventory.instances };
  let remaining = count;

  Object.values(instances)
    .filter(inst => inst.templateId === templateId && (inst.stackCount ?? 1) < maxStack)
    .sort((a, b) => (a.stackCount ?? 1) - (b.stackCount ?? 1))
    .forEach(inst => {
      if (remaining <= 0) return;
      const adding = Math.min(maxStack - (inst.stackCount ?? 1), remaining);
      instances[inst.id] = { ...inst, stackCount: (inst.stackCount ?? 1) + adding };
      remaining -= adding;
    });

  let nextNumber = getHighestInstanceNumber(instances) + 1;
  while (remaining > 0) {
    const stackCount = Math.min(maxStack, remaining);
    const id = formatInstanceId(nextNumber++);
    instances[id] = { id, templateId, rotation: 0, row: null, col: null, stackCount };
    remaining -= stackCount;
  }
  return { ...inventory, instances };
}

// Removes units of an item, emptying the smallest stacks first so partial ones
// go before full ones. An emptied stack is deleted and unequipped.
export function removeStackableUnits(inventory: Inventory, templateId: string, count: number): Inventory | null {
  if (count <= 0) return null;
  const instances = { ...inventory.instances };
  const emptied: string[] = [];
  let remaining = count;
  Object.values(instances)
    .filter(inst => inst.templateId === templateId)
    .sort((a, b) => (a.stackCount ?? 1) - (b.stackCount ?? 1))
    .forEach(inst => {
      if (remaining <= 0) return;
      const stackCount = inst.stackCount ?? 1;
      if (stackCount <= remaining) {
        delete instances[inst.id];
        emptied.push(inst.id);
        remaining -= stackCount;
      } else {
        instances[inst.id] = { ...inst, stackCount: stackCount - remaining };
        remaining = 0;
      }
    });
  if (remaining === count) return null;
  return { instances, equipped: getEquippedWithout(inventory.equipped, emptied) };
}

// ─── EQUIPMENT ───

export type EquipHeader = { type: 'header'; label: string };

export type EquipSlot = {
  type: 'slot';
  id: string;
  label: string;
  // A shorter label for the slot's card; empty means `label`.
  panelLabel: string;
  // Only items that need attunement may go here.
  attuneOnly: boolean;
  // Consecutive side-by-side slots share one row.
  inRow: boolean;
  visible: boolean;
};

export type EquipLayoutItem = EquipHeader | EquipSlot;

// A fresh copy of the default equip layout, headers and slots in order.
export function createDefaultEquipLayout(): EquipLayoutItem[] {
  const slot = (id: string, label: string, panelLabel = '', more: Partial<EquipSlot> = {}): EquipSlot => ({
    type: 'slot',
    id,
    label,
    panelLabel,
    attuneOnly: false,
    inRow: false,
    visible: true,
    ...more,
  });
  return [
    { type: 'header', label: 'Body' },
    slot('head', 'Headgear', 'Head'),
    slot('armor', 'Armor'),
    slot('cloak', 'Cloak'),
    slot('gloves', 'Gloves'),
    slot('boots', 'Footwear'),
    { type: 'header', label: 'Weapons' },
    slot('mainHand', 'Main Hand', 'Main', { inRow: true }),
    slot('offHand', 'Off Hand', 'Off', { inRow: true }),
    slot('ranged', 'Ranged', 'Ranged', { inRow: true }),
    { type: 'header', label: 'Wondrous' },
    slot('attune1', 'Slot I', '', { attuneOnly: true }),
    slot('attune2', 'Slot II', '', { attuneOnly: true }),
    slot('attune3', 'Slot III', '', { attuneOnly: true }),
  ];
}

// A saved layout entry in its full shape; null for anything that isn't a header or slot.
function normalizeEquipLayoutItem(value: unknown): EquipLayoutItem | null {
  const fields = asRecord(value);
  const label = typeof fields.label === 'string' ? fields.label : '';
  if (fields.type === 'header') return { type: 'header', label };
  if (fields.type !== 'slot' || typeof fields.id !== 'string' || !fields.id) return null;
  return {
    type: 'slot',
    id: fields.id,
    label,
    panelLabel: typeof fields.panelLabel === 'string' ? fields.panelLabel : '',
    attuneOnly: !!fields.attuneOnly,
    inRow: !!fields.inRow,
    visible: fields.visible !== false,
  };
}

// The character's equip layout: its saved one, or the default when it has none.
export function getEquipLayout(saved: unknown): EquipLayoutItem[] {
  if (!Array.isArray(saved) || !saved.length || !asRecord(saved[0]).type) return createDefaultEquipLayout();
  const layout = saved.map(normalizeEquipLayoutItem).filter((item): item is EquipLayoutItem => item !== null);
  return layout.length ? layout : createDefaultEquipLayout();
}

// A new slot for the layout editor, with a random id that no other slot holds.
export function createEquipSlot(layout: readonly EquipLayoutItem[], random: () => number = Math.random): EquipSlot {
  let id = '';
  do id = 'slot_' + random().toString(36).slice(2, 6);
  while (layout.some(item => item.type === 'slot' && item.id === id));
  return { type: 'slot', id, label: 'New Slot', panelLabel: '', attuneOnly: false, inRow: false, visible: true };
}

// The slot an instance is equipped in, or null.
export function getEquippedSlotId(equipped: Record<string, string | null>, instanceId: string): string | null {
  return Object.entries(equipped).find(([, id]) => id === instanceId)?.[0] ?? null;
}

// The equipped slots with every slot holding one of `instanceIds` cleared.
function getEquippedWithout(equipped: Record<string, string | null>, instanceIds: string[]): Inventory['equipped'] {
  const ids = new Set(instanceIds);
  if (!Object.values(equipped).some(id => id && ids.has(id))) return equipped;
  return Object.fromEntries(Object.entries(equipped).filter(([, id]) => !id || !ids.has(id)));
}

// Whether an item may go in a slot: an attunement slot takes only items that need it.
export function canEquipInSlot(slot: EquipSlot, template: ItemTemplate | undefined): boolean {
  return !!template && !(slot.attuneOnly && !template.attunement);
}

// Equips an instance in a slot, moving it out of any slot it already holds.
export function equipInstance(inventory: Inventory, instanceId: string, slotId: string): Inventory | null {
  if (!inventory.instances[instanceId]) return null;
  return {
    ...inventory,
    equipped: { ...getEquippedWithout(inventory.equipped, [instanceId]), [slotId]: instanceId },
  };
}

// Empties a slot.
export function unequipSlot(inventory: Inventory, slotId: string): Inventory | null {
  if (!(slotId in inventory.equipped)) return null;
  const equipped = { ...inventory.equipped };
  delete equipped[slotId];
  return { ...inventory, equipped };
}

// The visible slots an item may be equipped in, for its Equip menu.
export function getEligibleSlots(layout: readonly EquipLayoutItem[], template: ItemTemplate | undefined): EquipSlot[] {
  return layout.filter(
    (item): item is EquipSlot => item.type === 'slot' && item.visible && canEquipInSlot(item, template),
  );
}

// The instances a slot's picker offers: anything owned that may go in it.
export function getSlotCandidates(instances: InstanceMap, templates: TemplateMap, slot: EquipSlot): ItemInstance[] {
  return Object.values(instances).filter(inst => canEquipInSlot(slot, templates[inst.templateId]));
}

// ─── WEIGHT AND VALUE ───

// One instance's weight in lb: its units for a stack, its cells otherwise.
export function getInstanceWeight(instance: ItemInstance, template: ItemTemplate): number {
  if (isStackable(template)) return getItemUnitWeight(template) * (instance.stackCount ?? 1);
  return getShapeWeight(template.shape);
}

// One instance's worth: its template's cost, times the units in a stack.
export function getInstanceValue(instance: ItemInstance, template: ItemTemplate): Cost {
  const unit = normalizeCost(template.cost);
  const count = isStackable(template) ? (instance.stackCount ?? 1) : 1;
  const total = createZeroCost();
  COIN_DENOMS.forEach(denom => {
    total[denom] = Math.round(unit[denom] * count * 100) / 100;
  });
  return total;
}

// The list layout's rows: what is placed in a grid, by name, then id.
export function getInventoryListInstances(
  instances: InstanceMap,
  templates: TemplateMap,
  gridId: GridId,
): ItemInstance[] {
  return getPlacedInGrid(instances, gridId)
    .filter(inst => templates[inst.templateId])
    .sort(
      (a, b) => templates[a.templateId].name.localeCompare(templates[b.templateId].name) || a.id.localeCompare(b.id),
    );
}

// A grid's size: the main grid's from Strength, a container's from its template.
export function getGridSize(
  instances: InstanceMap,
  templates: TemplateMap,
  gridId: GridId,
  mainRows: number,
  mainCols: number,
): { rows: number; cols: number } {
  if (gridId === null) return { rows: mainRows, cols: mainCols };
  return getContainerSize(templates[instances[gridId]?.templateId ?? '']);
}

// The bounding-box size of an instance as it lies.
export function getInstanceDims(instance: ItemInstance, template: ItemTemplate): { rows: number; cols: number } {
  return getShapeDims(getInstanceShape(instance, template));
}
