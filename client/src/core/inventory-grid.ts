// ─── inventory-grid.ts ───
// Grid occupancy, carried weight and encumbrance, ported from the root grid.js,
// modals.js (rebuildGrid) and render-stats.js. Pure: callers pass instances,
// templates and Strength in, and get new grids back.
//
// The grid is authoritative for occupancy; anything drawn is only a picture of it.
// The grid can shrink under its items (Strength drops, a container template gets
// smaller), so a rebuild must unplace whatever no longer fits: an item left off the
// edge would sit clipped out of sight while still being weighed.
import { GRID_COLS } from './constants.ts';
import type { ItemInstance, ItemTemplate, Shape } from './item-types.ts';
import { getRotatedShape, getShapeCells, getShapeWeight } from './shapes.ts';
import { getItemUnitWeight, isStackable } from './stacking.ts';

const DEFAULT_CONTAINER_SIZE = 5; // rows and columns of a container template that names none
const POUNDS_PER_STRENGTH_NORMAL = 15; // carried weight past Str × this is Encumbered
const POUNDS_PER_STRENGTH_HEAVY = 30; // past Str × this is Heavily Encumbered

// Rows of cells; each cell holds the id of the instance covering it, or null.
export type OccupancyGrid = (string | null)[][];

// 0 = none, 1 = Encumbered, 2 = Heavily Encumbered.
export type EncumbranceLevel = 0 | 1 | 2;

export type InstanceMap = Record<string, ItemInstance>;
export type TemplateMap = Record<string, ItemTemplate>;

export type InventoryGrids = {
  grid: OccupancyGrid;
  // A grid for every container instance, placed or not, keyed by its instance id.
  containerGrids: Record<string, OccupancyGrid>;
  // The instances with every one that no longer fits unplaced (row and col null).
  instances: InstanceMap;
  // Which instances this rebuild unplaced, in the order it found them.
  unplacedIds: string[];
};

// ─── SIZES ───

// Main inventory rows: three per point of Strength.
export function getMainGridRows(strength: number): number {
  return strength * 3;
}

// Rows that carry no encumbrance: one per point of Strength.
export function getNormalRows(strength: number): number {
  return strength;
}

// A container template's interior size; 5 × 5 when it names none.
export function getContainerSize(template: ItemTemplate | undefined): { rows: number; cols: number } {
  return {
    rows: template?.containerRows ?? DEFAULT_CONTAINER_SIZE,
    cols: template?.containerCols ?? DEFAULT_CONTAINER_SIZE,
  };
}

// An empty grid of the given size.
export function createEmptyGrid(rows: number, cols: number): OccupancyGrid {
  return Array.from({ length: rows }, () => Array<string | null>(cols).fill(null));
}

// ─── OCCUPANCY ───

// Whether an instance counts as on a grid (a stashed one has `row: null`).
export function isPlaced(instance: Pick<ItemInstance, 'row'>): boolean {
  return instance.row !== null && instance.row !== undefined;
}

// Whether `shape` fits at (gridRow, gridCol): every filled cell in bounds and free,
// or held by `excludeInstanceId` (the item being moved).
export function fitsInGrid(
  grid: OccupancyGrid,
  cols: number,
  shape: Shape,
  gridRow: number,
  gridCol: number,
  excludeInstanceId: string | null = null,
): boolean {
  return getShapeCells(shape, gridRow, gridCol).every(({ row, col }) => {
    if (row < 0 || row >= grid.length || col < 0 || col >= cols) return false;
    const occupant = grid[row][col];
    return !occupant || occupant === excludeInstanceId;
  });
}

// Marks the shape's cells as held by the instance. Mutates `grid`.
export function placeOnGrid(
  grid: OccupancyGrid,
  instanceId: string,
  shape: Shape,
  gridRow: number,
  gridCol: number,
): void {
  getShapeCells(shape, gridRow, gridCol).forEach(({ row, col }) => {
    if (grid[row]) grid[row][col] = instanceId;
  });
}

// Clears every cell the instance holds. Mutates `grid`.
export function removeFromGrid(grid: OccupancyGrid, instanceId: string): void {
  grid.forEach(row =>
    row.forEach((occupant, col) => {
      if (occupant === instanceId) row[col] = null;
    }),
  );
}

// ─── REBUILD ───

// Places each instance in the grid its filter selects, unplacing those that don't fit.
function placeInstancesInto(
  instances: InstanceMap,
  templates: TemplateMap,
  getGridFor: (instance: ItemInstance) => OccupancyGrid | null,
  unplace: (instance: ItemInstance) => void,
): void {
  Object.values(instances).forEach(instance => {
    if (!isPlaced(instance)) return;
    const template = templates[instance.templateId];
    if (!template) return;
    const grid = getGridFor(instance);
    if (!grid) return;
    const shape = getRotatedShape(template.shape, instance.rotation);
    const row = instance.row as number;
    const col = instance.col as number;
    if (fitsInGrid(grid, grid[0]?.length ?? 0, shape, row, col)) placeOnGrid(grid, instance.id, shape, row, col);
    else unplace(instance);
  });
}

// Rebuilds the main grid and every container grid from the instances, for a
// character of the given Strength. Containers come first, so their contents settle
// before the main grid; within each grid the first instance to claim a cell keeps it.
export function buildInventoryGrids(instances: InstanceMap, templates: TemplateMap, strength: number): InventoryGrids {
  const nextInstances: InstanceMap = { ...instances };
  const unplacedIds: string[] = [];
  const unplace = (instance: ItemInstance) => {
    nextInstances[instance.id] = { ...instance, row: null, col: null };
    unplacedIds.push(instance.id);
  };

  // A grid for every container instance, then the items stored inside them.
  const containerGrids: Record<string, OccupancyGrid> = {};
  Object.values(instances).forEach(instance => {
    const template = templates[instance.templateId];
    if (!template?.container) return;
    const { rows, cols } = getContainerSize(template);
    containerGrids[instance.id] = createEmptyGrid(rows, cols);
  });
  placeInstancesInto(
    instances,
    templates,
    instance => (instance.containerId ? (containerGrids[instance.containerId] ?? null) : null),
    unplace,
  );

  // The main grid, sized by Strength, with everything not inside a container.
  const grid = createEmptyGrid(getMainGridRows(strength), GRID_COLS);
  placeInstancesInto(instances, templates, instance => (instance.containerId ? null : grid), unplace);

  return { grid, containerGrids, instances: nextInstances, unplacedIds };
}

// ─── WEIGHT AND ENCUMBRANCE ───

// Total weight in lb of every owned instance, placed, stashed or inside a container.
export function getTotalCarriedWeight(instances: InstanceMap, templates: TemplateMap): number {
  return Object.values(instances).reduce((sum, instance) => {
    const template = templates[instance.templateId];
    if (!template) return sum;
    if (isStackable(template)) return sum + getItemUnitWeight(template) * instance.stackCount;
    return sum + getShapeWeight(getRotatedShape(template.shape, instance.rotation));
  }, 0);
}

// Carried weight rounded to the hundredth, as the readout shows and encumbrance compares it.
export function getRoundedCarriedWeight(instances: InstanceMap, templates: TemplateMap): number {
  return Math.round(getTotalCarriedWeight(instances, templates) * 100) / 100;
}

// Encumbrance from placement alone: anything reaching below row Str is Encumbered,
// below row 2 × Str Heavily Encumbered.
export function getZoneEncumbranceLevel(
  instances: InstanceMap,
  templates: TemplateMap,
  strength: number,
): EncumbranceLevel {
  let level: EncumbranceLevel = 0;
  Object.values(instances).forEach(instance => {
    if (instance.containerId || !isPlaced(instance)) return;
    const template = templates[instance.templateId];
    if (!template) return;
    const bottomRow = (instance.row as number) + getRotatedShape(template.shape, instance.rotation).length - 1;
    if (bottomRow >= strength * 2) level = 2;
    else if (bottomRow >= strength && level < 1) level = 1;
  });
  return level;
}

// The character's encumbrance: by weight, raised by placement. The inventory readout
// and the sheet's Statuses both read this, so they can't disagree.
export function getEncumbranceLevel(
  instances: InstanceMap,
  templates: TemplateMap,
  strength: number,
): EncumbranceLevel {
  const carried = getRoundedCarriedWeight(instances, templates);
  const zoneLevel = getZoneEncumbranceLevel(instances, templates, strength);
  if (carried > strength * POUNDS_PER_STRENGTH_HEAVY || zoneLevel >= 2) return 2;
  if (carried > strength * POUNDS_PER_STRENGTH_NORMAL || zoneLevel >= 1) return 1;
  return 0;
}

// The most weight carried before Encumbered.
export function getCarryingCapacity(strength: number): number {
  return strength * POUNDS_PER_STRENGTH_NORMAL;
}

// ─── IDS ───

// The highest n among the instances' 'inst_<n>' ids, or 0.
export function getHighestInstanceNumber(instances: InstanceMap): number {
  return Object.keys(instances)
    .map(id => parseInt(id.slice('inst_'.length), 10))
    .filter(n => !isNaN(n))
    .reduce((highest, n) => Math.max(highest, n), 0);
}

// The instance id for a number ('inst_<n>').
export function formatInstanceId(instanceNumber: number): string {
  return 'inst_' + instanceNumber;
}

// A fresh custom item template id.
export function createCustomTemplateId(): string {
  return 'custom_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
}
