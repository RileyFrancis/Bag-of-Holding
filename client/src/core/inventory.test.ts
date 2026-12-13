// ─── inventory.test.ts ───
// Inventory moves must match the root app: random sequences of placing, list
// adds, drags, stack merges, rotations, stashing, removal, equipping, coins and
// Strength changes run through the root scripts and the port side by side, and
// the instances, equip slots and grid are compared after every step. Then
// hand-written cases for what the port does differently.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { buildInventoryGrids, fitsInGrid, getHighestInstanceNumber, type TemplateMap } from './inventory-grid.ts';
import {
  addStackableUnits,
  addTemplateToFirstFreeSpot,
  addToStash,
  canMoveIntoGrid,
  dropInstance,
  equipInstance,
  getCoinCounts,
  getCoinTemplateIds,
  getEquipLayout,
  getMainGridVisibleRows,
  getPlacedContainers,
  getPlacedInGrid,
  placeNewInstance,
  removeInstances,
  removeStackableUnits,
  removeStashedInGrid,
  rotateInstanceInPlace,
  stashAllInGrid,
  stashInstance,
  unequipSlot,
  createDefaultEquipLayout,
  type GridArea,
  type GridId,
  type Inventory,
} from './inventory.ts';
import { buildItemCatalogue } from './item-catalogue.ts';
import type { ItemTemplate } from './item-types.ts';
import { getRotatedShape } from './shapes.ts';
import { getItemStackSize } from './stacking.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const catalogue = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  JSON.parse(readSharedDataFile('magic-items.json')).items,
);
const TEMPLATES: TemplateMap = Object.fromEntries(catalogue.items.map(item => [item.id, item]));
const PLACEABLE = catalogue.items.filter(item => !item.abstract);
const SMALL = PLACEABLE.filter(item => item.shape.length * item.shape[0].length <= 6);
const CONTAINERS = PLACEABLE.filter(item => item.container);
const STACKABLES = PLACEABLE.filter(item => getItemStackSize(item) > 1);
const SLOT_IDS = createDefaultEquipLayout().flatMap(item => (item.type === 'slot' ? [item.id] : []));
const COIN_IDS = Object.values(getCoinTemplateIds(TEMPLATES)).filter((id): id is string => !!id);

// ─── THE ROOT APP ───

const noop = () => {};
const root = loadRootScripts(
  [
    'constants.js',
    'shapes.js',
    'helpers.js',
    'state.js',
    'grid.js',
    'modals.js',
    'render-stats.js',
    'equipment.js',
    'interaction-placing.js',
    'interaction-drag.js',
    'interaction-context.js',
    'inventory-list.js',
  ],
  {
    getEffectiveAbilityScore: (character: { abilities: Record<string, number> }, id: string) => character.abilities[id],
    isReadOnly: () => false,
    setTimeout: () => 0,
    buildGrid: noop,
    renderAllItems: noop,
    renderPlacedItem: noop,
    updateGridFade: noop,
    renderItemList: noop,
    updateWeightDisplay: noop,
    scheduleSaveAndSync: noop,
    hideGhost: noop,
    clearHighlights: noop,
    setGhostVisibility: noop,
    stopDragAutoScroll: noop,
    clearTooltip: noop,
  },
);
const rootState = evaluateInRootScope<Record<string, unknown>>(root, 'state');
// Drawing defined in the loaded files themselves is swapped out after they load.
['renderEquipPanel', 'renderStash', 'renderContainerTabs', 'renderInventoryList'].forEach(name =>
  evaluateInRootScope(root, `${name} = () => {}`),
);
evaluateInRootScope(root, 'getGridPosAtCursor = () => __dropPos');

// Runs a root expression with `args` in scope as `__args`.
function runRoot(expression: string, ...args: unknown[]): unknown {
  root.__args = args;
  return evaluateInRootScope(root, expression);
}

// The root's drag from pick-up to drop: off the grid, turned, then let go at (row, col).
function runRootDrag(id: string, rotation: number, row: number, col: number): void {
  const instance = (
    rootState.instances as Record<string, { row: number | null; col: number | null; rotation: number }>
  )[id];
  rootState.mode = 'dragging';
  rootState.dragging = {
    instanceId: id,
    anchorRow: 0,
    anchorCol: 0,
    origRow: instance.row,
    origCol: instance.col,
    origRotation: instance.rotation,
  };
  runRoot('removeFromGrid(__args[0])', id);
  instance.rotation = rotation;
  root.__dropPos = { row, col };
  runRoot('_onDragEnd({ clientX: 0, clientY: 0 })');
}

// The root leaves a slot pointing at an instance it deletes; the port clears it.
// Cleared here too, so a reused id can't inherit the stale slot.
function dropRootDanglingSlots(): void {
  const instances = rootState.instances as Record<string, unknown>;
  const equipped = rootState.equipped as Record<string, string>;
  rootState.equipped = Object.fromEntries(Object.entries(equipped).filter(([, id]) => instances[id]));
}

// ─── THE PORT ───

type Session = { inventory: Inventory; strength: number; gridId: GridId };

function getArea(session: Session): GridArea {
  const grids = buildInventoryGrids(session.inventory.instances, TEMPLATES, session.strength);
  const grid = session.gridId ? grids.containerGrids[session.gridId] : grids.grid;
  return { grid, cols: grid[0]?.length ?? 0 };
}

// ─── RANDOM STEPS ───

type Step = { name: string; runPort: (s: Session) => void; runRoot: () => void };

function getActiveInstances(session: Session) {
  return Object.values(session.inventory.instances).filter(inst => (inst.containerId ?? null) === session.gridId);
}

function pickStep(random: Random, session: Session): Step | null {
  const active = getActiveInstances(session);
  const placed = active.filter(inst => inst.row !== null);
  const all = Object.values(session.inventory.instances);
  const roll = random();

  if (roll < 0.22) {
    const template = random() < 0.15 && !session.gridId ? pick(random, CONTAINERS) : pick(random, SMALL);
    const rotation = pickInt(random, 0, 3);
    const area = getArea(session);
    const shape = getRotatedShape(template.shape, rotation);
    const row = pickInt(random, 0, Math.max(0, area.grid.length - 1));
    const col = pickInt(random, 0, Math.max(0, area.cols - 1));
    if (!fitsInGrid(area.grid, area.cols, shape, row, col)) return null;
    const count = pickInt(random, 1, getItemStackSize(template));
    return {
      name: `place ${template.id}`,
      runPort: s => {
        s.inventory = placeNewInstance(s.inventory, template.id, rotation, row, col, count, s.gridId).inventory;
      },
      runRoot: () => runRoot('finalizePlacement(...__args)', template, shape, rotation, row, col, count),
    };
  }
  if (roll < 0.32) {
    const template = random() < 0.5 ? pick(random, STACKABLES) : pick(random, SMALL);
    const count = pickInt(random, 1, getItemStackSize(template));
    return {
      name: `list add ${template.id}`,
      runPort: s => {
        s.inventory = addTemplateToFirstFreeSpot(s.inventory, template, count, getArea(s), s.gridId).inventory;
      },
      runRoot: () => runRoot('_addTemplateCopies(...__args)', template, count),
    };
  }
  if (roll < 0.37) {
    const template = pick(random, SMALL);
    return {
      name: `stash ${template.id}`,
      runPort: s => {
        s.inventory = addToStash(s.inventory, template.id, s.gridId).inventory;
      },
      runRoot: () => runRoot('addToStash(__args[0])', template.id),
    };
  }
  if (roll < 0.6 && active.length) {
    const instance = pick(random, active);
    const area = getArea(session);
    // Half the drags aim at another stack of the same item, to merge.
    const sameKind = placed.filter(p => p.templateId === instance.templateId && p.id !== instance.id);
    const target = sameKind.length && random() < 0.5 ? pick(random, sameKind) : null;
    const row = target ? (target.row as number) : pickInt(random, -1, area.grid.length);
    const col = target ? (target.col as number) : pickInt(random, -1, area.cols);
    const rotation = target ? instance.rotation : pickInt(random, 0, 3);
    return {
      name: `drag ${instance.id} to ${row},${col}`,
      runPort: s => {
        s.inventory =
          dropInstance(s.inventory, TEMPLATES, getArea(s), s.gridId, instance.id, rotation, row, col) ?? s.inventory;
      },
      runRoot: () => runRootDrag(instance.id, rotation, row, col),
    };
  }
  if (roll < 0.66 && placed.length) {
    const instance = pick(random, placed);
    return {
      name: `rotate ${instance.id}`,
      runPort: s => {
        s.inventory = rotateInstanceInPlace(s.inventory, TEMPLATES, getArea(s), instance.id) ?? s.inventory;
      },
      runRoot: () => runRoot('_rotateInstance(__args[0])', instance.id),
    };
  }
  if (roll < 0.68) {
    return {
      name: 'stash all',
      runPort: s => {
        s.inventory = stashAllInGrid(s.inventory, s.gridId) ?? s.inventory;
      },
      runRoot: () => runRoot('stashAllItems()'),
    };
  }
  if (roll < 0.73 && all.length) {
    const instance = pick(random, all);
    return {
      name: `remove ${instance.id}`,
      runPort: s => {
        s.inventory = removeInstances(s.inventory, TEMPLATES, [instance.id]) ?? s.inventory;
        if (!s.inventory.instances[s.gridId ?? '']) s.gridId = null;
      },
      runRoot: () => runRoot('removeInstance(__args[0])', instance.id),
    };
  }
  if (roll < 0.8 && all.length) {
    const instance = pick(random, all);
    const slotId = pick(random, SLOT_IDS);
    return {
      name: `equip ${instance.id} in ${slotId}`,
      runPort: s => {
        s.inventory = equipInstance(s.inventory, instance.id, slotId) ?? s.inventory;
      },
      runRoot: () => runRoot('equipItem(...__args)', instance.id, slotId),
    };
  }
  if (roll < 0.83) {
    const slotId = pick(random, SLOT_IDS);
    return {
      name: `unequip ${slotId}`,
      runPort: s => {
        s.inventory = unequipSlot(s.inventory, slotId) ?? s.inventory;
      },
      runRoot: () => runRoot('_unequipSlot(__args[0])', slotId),
    };
  }
  if (roll < 0.88) {
    const coinId = pick(random, COIN_IDS);
    const count = pickInt(random, 1, 180);
    return {
      name: `add ${count} ${coinId}`,
      runPort: s => {
        s.inventory = addStackableUnits(s.inventory, TEMPLATES, coinId, count) ?? s.inventory;
      },
      runRoot: () => runRoot('addStackableUnits(...__args)', coinId, count),
    };
  }
  if (roll < 0.92) {
    const coinId = pick(random, COIN_IDS);
    const count = pickInt(random, 1, 120);
    return {
      name: `remove ${count} ${coinId}`,
      runPort: s => {
        s.inventory = removeStackableUnits(s.inventory, coinId, count) ?? s.inventory;
      },
      runRoot: () => runRoot('removeCoinsFromInventory(...__args)', coinId, count),
    };
  }
  if (roll < 0.96) {
    const containers = getPlacedContainers(session.inventory.instances, TEMPLATES);
    const gridId = containers.length && random() < 0.7 ? pick(random, containers).id : null;
    return {
      name: `open ${gridId ?? 'main'}`,
      runPort: s => {
        s.gridId = gridId;
      },
      runRoot: () => {
        rootState.activeContainer = gridId;
      },
    };
  }
  const strength = pickInt(random, 1, 14);
  return {
    name: `strength ${strength}`,
    runPort: s => {
      s.strength = strength;
      s.gridId = null;
      s.inventory = {
        ...s.inventory,
        instances: buildInventoryGrids(s.inventory.instances, TEMPLATES, strength).instances,
      };
    },
    runRoot: () => {
      (rootState.character as { abilities: { str: number } }).abilities.str = strength;
      runRoot('rebuildGrid()');
    },
  };
}

function runSequence(seed: number, steps: number): void {
  const random = createRandom(seed);
  const strength = pickInt(random, 2, 12);
  const session: Session = { inventory: { instances: {}, equipped: {} }, strength, gridId: null };
  rootState.character = { abilities: { str: strength } };
  rootState.db = TEMPLATES;
  rootState.instances = {};
  rootState.equipped = {};
  rootState.activeContainer = null;
  rootState.mode = 'idle';
  runRoot('rebuildGrid()');

  for (let i = 0; i < steps; i++) {
    const step = pickStep(random, session);
    if (!step) continue;
    // The root mints ids from a counter; point it where the port's next id is.
    runRoot(`nextInstanceNumber = ${getHighestInstanceNumber(session.inventory.instances) + 1}`);
    step.runPort(session);
    step.runRoot();
    dropRootDanglingSlots();

    const where = `seed ${seed}, step ${i} (${step.name})`;
    assert.deepStrictEqual(toPlainData(session.inventory.instances), toPlainData(rootState.instances), where);
    assert.deepStrictEqual(toPlainData(session.inventory.equipped), toPlainData(rootState.equipped), where);
    assert.equal(session.gridId, rootState.activeContainer ?? null, where);
    const rootGrid = session.gridId
      ? (rootState.containerGrids as Record<string, unknown>)[session.gridId]
      : rootState.grid;
    assert.deepStrictEqual(getArea(session).grid, toPlainData(rootGrid), where);
  }
}

describe('inventory moves against the root app', () => {
  it('matches on random sequences of moves', () => {
    for (let seed = 1; seed <= 120; seed++) runSequence(seed, 70);
  });
});

// ─── HAND-WRITTEN CASES ───

const coinIds = getCoinTemplateIds(TEMPLATES);
const gp = TEMPLATES[coinIds.gp as string];
const bag = CONTAINERS[0];
const dagger = PLACEABLE.find(item => item.name === 'Dagger') as ItemTemplate;

function getMainArea(inventory: Inventory, strength = 10): GridArea {
  const grids = buildInventoryGrids(inventory.instances, TEMPLATES, strength);
  return { grid: grids.grid, cols: grids.grid[0].length };
}

describe('inventory moves', () => {
  it('merges a dragged stack into a stack with room and keeps the rest where it was', () => {
    let inventory: Inventory = { instances: {}, equipped: {} };
    const size = getItemStackSize(gp);
    inventory = placeNewInstance(inventory, gp.id, 0, 0, 0, size - 3, null).inventory;
    inventory = placeNewInstance(inventory, gp.id, 0, 0, 1, 5, null).inventory;
    const merged = dropInstance(inventory, TEMPLATES, getMainArea(inventory), null, 'inst_2', 0, 0, 0) as Inventory;
    assert.equal(merged.instances.inst_1.stackCount, size);
    assert.equal(merged.instances.inst_2.stackCount, 2);
    assert.equal(merged.instances.inst_2.col, 1);
  });

  it('removes a container with its contents and clears their slots', () => {
    let inventory: Inventory = { instances: {}, equipped: {} };
    inventory = placeNewInstance(inventory, bag.id, 0, 0, 0, 1, null).inventory;
    inventory = placeNewInstance(inventory, dagger.id, 0, 0, 0, 1, 'inst_1').inventory;
    inventory = addToStash(inventory, dagger.id, 'inst_1').inventory;
    inventory = equipInstance(inventory, 'inst_2', 'mainHand') as Inventory;
    const removed = removeInstances(inventory, TEMPLATES, ['inst_1']) as Inventory;
    assert.deepEqual(removed.instances, {});
    assert.deepEqual(removed.equipped, {});
  });

  it('deletes the Needs Placement list of one grid only, with any stashed container’s contents', () => {
    let inventory: Inventory = { instances: {}, equipped: {} };
    inventory = addToStash(inventory, bag.id, null).inventory;
    inventory = addToStash(inventory, dagger.id, 'inst_1').inventory;
    inventory = placeNewInstance(inventory, dagger.id, 0, 0, 0, 1, null).inventory;
    const cleared = removeStashedInGrid(inventory, TEMPLATES, null) as Inventory;
    assert.deepEqual(Object.keys(cleared.instances), ['inst_3']);
  });

  it('stashes one item and unequips it', () => {
    let inventory: Inventory = { instances: {}, equipped: {} };
    inventory = placeNewInstance(inventory, dagger.id, 0, 2, 3, 1, null).inventory;
    inventory = equipInstance(inventory, 'inst_1', 'mainHand') as Inventory;
    const stashed = stashInstance(inventory, 'inst_1') as Inventory;
    assert.equal(stashed.instances.inst_1.row, null);
    assert.deepEqual(stashed.equipped, {});
  });

  it('never moves a container into a container', () => {
    const inventory = placeNewInstance({ instances: {}, equipped: {} }, bag.id, 0, 0, 0, 1, null).inventory;
    assert.equal(canMoveIntoGrid(inventory.instances.inst_1, TEMPLATES, 'inst_9'), false);
    assert.equal(canMoveIntoGrid(inventory.instances.inst_1, TEMPLATES, null), true);
  });

  it('counts coins wherever they are', () => {
    let inventory: Inventory = { instances: {}, equipped: {} };
    inventory = addStackableUnits(inventory, TEMPLATES, gp.id, 75) as Inventory;
    inventory = placeNewInstance(inventory, gp.id, 0, 0, 0, 4, null).inventory;
    assert.equal(getCoinCounts(inventory.instances, TEMPLATES).gp, 79);
  });

  it('shows four rows past the lowest item, within the grid', () => {
    const inventory = placeNewInstance({ instances: {}, equipped: {} }, dagger.id, 0, 14, 0, 1, null).inventory;
    assert.deepEqual(getMainGridVisibleRows(inventory.instances, TEMPLATES, 30, 10), {
      visibleRows: 19,
      fadeFromRow: 15,
    });
    assert.deepEqual(getMainGridVisibleRows({}, TEMPLATES, 12, 4), { visibleRows: 8, fadeFromRow: 4 });
    assert.equal(getPlacedInGrid(inventory.instances, null).length, 1);
  });

  it('reads a saved equip layout, falling back to the default', () => {
    assert.deepEqual(getEquipLayout([]), createDefaultEquipLayout());
    assert.deepEqual(getEquipLayout(['head']), createDefaultEquipLayout());
    assert.deepEqual(
      getEquipLayout([
        { type: 'header', label: 'Hands' },
        { type: 'slot', id: 'ring', label: 'Ring' },
      ]),
      [
        { type: 'header', label: 'Hands' },
        { type: 'slot', id: 'ring', label: 'Ring', panelLabel: '', attuneOnly: false, inRow: false, visible: true },
      ],
    );
  });
});
