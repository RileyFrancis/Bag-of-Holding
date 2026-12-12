// ─── inventory-grid.test.ts ───
// Grid rebuilds, weight and encumbrance must match the root app on random
// inventories built from the real item catalogue, then hand-written cases.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import {
  buildInventoryGrids,
  createEmptyGrid,
  fitsInGrid,
  getEncumbranceLevel,
  getHighestInstanceNumber,
  getTotalCarriedWeight,
  getZoneEncumbranceLevel,
  placeOnGrid,
  removeFromGrid,
  type InstanceMap,
  type TemplateMap,
} from './inventory-grid.ts';
import { buildItemCatalogue } from './item-catalogue.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const catalogue = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  JSON.parse(readSharedDataFile('magic-items.json')).items,
);
// Every shipped container names its size, so a custom one that doesn't stands in
// for homebrew and exercises the 5 × 5 default.
const UNSIZED_CONTAINER: ItemTemplate = {
  ...(catalogue.items.find(item => item.container) as ItemTemplate),
  id: 'custom_unsized_bag',
  containerRows: undefined,
  containerCols: undefined,
};
const TEMPLATES: TemplateMap = Object.fromEntries([...catalogue.items, UNSIZED_CONTAINER].map(item => [item.id, item]));
const PLACEABLE = Object.values(TEMPLATES).filter(item => !item.abstract);
const CONTAINERS = PLACEABLE.filter(item => item.container);
const STACKABLES = PLACEABLE.filter(item => (item.stackSize ?? 1) > 1);

// ─── THE ROOT APP ───

type RootGridResult = {
  grid: unknown;
  containerGrids: unknown;
  instances: unknown;
  weight: number;
  encumbrance: number;
};

// The root's rebuildGrid() and readouts, run against the root `state`. Drawing is
// stubbed; Strength comes straight from the abilities, as no tag effects apply.
const root = loadRootScripts(
  ['constants.js', 'shapes.js', 'helpers.js', 'state.js', 'grid.js', 'modals.js', 'render-stats.js'],
  {
    getEffectiveAbilityScore: (character: { abilities: Record<string, number> }, id: string) => character.abilities[id],
    buildGrid: () => {},
    renderContainerTabs: () => {},
    renderAllItems: () => {},
    updateWeightDisplay: () => {},
  },
);

function runRootRebuild(instances: InstanceMap, strength: number): RootGridResult {
  const rootState = evaluateInRootScope<Record<string, unknown>>(root, 'state');
  rootState.instances = structuredClone(instances);
  rootState.db = TEMPLATES;
  rootState.character = { abilities: { str: strength } };
  rootState.activeContainer = null;
  evaluateInRootScope(root, 'rebuildGrid()');
  return {
    grid: rootState.grid,
    containerGrids: rootState.containerGrids,
    instances: rootState.instances,
    weight: evaluateInRootScope<number>(root, 'getTotalCarriedWeight()'),
    encumbrance: evaluateInRootScope<number>(root, 'getEncumbranceLevel()'),
  };
}

// ─── SEEDED RANDOM INVENTORIES ───

function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)];
}

function pickTemplate(random: () => number): ItemTemplate {
  const roll = random();
  if (roll < 0.15) return pick(random, CONTAINERS);
  if (roll < 0.3) return pick(random, STACKABLES);
  return pick(random, PLACEABLE);
}

// An inventory of overlapping, out-of-bounds, stashed and contained items, some
// naming a missing template or a container that doesn't exist.
function createRandomInventory(random: () => number): { instances: InstanceMap; strength: number } {
  const strength = pick(random, [0, 1, 3, 8, 10, 15, 20, 30]);
  const count = Math.floor(random() * 25);
  const instances: InstanceMap = {};
  for (let i = 1; i <= count; i++) {
    const id = `inst_${i}`;
    const template = random() < 0.05 ? { id: 'missing-template' } : pickTemplate(random);
    const isStashed = random() < 0.15;
    const earlierIds = Object.keys(instances);
    const instance: ItemInstance = {
      id,
      templateId: template.id,
      rotation: Math.floor(random() * 4),
      row: isStashed ? null : Math.floor(random() * (strength * 3 + 4)) - 1,
      col: isStashed ? null : Math.floor(random() * 17) - 1,
      stackCount: 1 + Math.floor(random() * 30),
    };
    if (random() < 0.3 && earlierIds.length) {
      instance.containerId = random() < 0.1 ? 'inst_gone' : pick(random, earlierIds);
      instance.row = Math.floor(random() * 7) - 1;
      instance.col = Math.floor(random() * 7) - 1;
    }
    instances[id] = instance;
  }
  return { instances, strength };
}

describe('grid parity with the root app (seeded random inventories)', () => {
  const CASES = 600;

  it(`rebuilds ${CASES} inventories identically`, () => {
    let unplacedTotal = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const { instances, strength } = createRandomInventory(createRandom(seed));
      const port = buildInventoryGrids(instances, TEMPLATES, strength);
      const rootResult = runRootRebuild(instances, strength);
      unplacedTotal += port.unplacedIds.length;
      const portResult = {
        grid: port.grid,
        containerGrids: port.containerGrids,
        instances: port.instances,
        weight: getTotalCarriedWeight(port.instances, TEMPLATES),
        encumbrance: getEncumbranceLevel(port.instances, TEMPLATES, strength),
      };
      for (const key of Object.keys(portResult) as (keyof RootGridResult)[]) {
        if (isDeepStrictEqual(toPlainData(portResult[key]), toPlainData(rootResult[key]))) continue;
        assert.fail(`${key} differs for seed ${seed} (strength ${strength})`);
      }
    }
    // The random inventories must actually exercise unplacing, or this proves little.
    assert.ok(unplacedTotal > CASES, `only ${unplacedTotal} unplaced across all cases`);
  });
});

describe('occupancy', () => {
  const lShape = [
    [1, 0],
    [1, 1],
  ];

  it('fits a shape into free cells and not over another item', () => {
    const grid = createEmptyGrid(3, 3);
    assert.ok(fitsInGrid(grid, 3, lShape, 0, 0));
    placeOnGrid(grid, 'inst_1', lShape, 0, 0);
    assert.equal(fitsInGrid(grid, 3, [[1]], 1, 1), false);
    assert.ok(fitsInGrid(grid, 3, [[1]], 0, 1), 'the hollow of the L is free');
  });

  it('lets an item fit over its own cells when moving', () => {
    const grid = createEmptyGrid(3, 3);
    placeOnGrid(grid, 'inst_1', lShape, 0, 0);
    assert.ok(fitsInGrid(grid, 3, lShape, 1, 0, 'inst_1'));
  });

  it('rejects a shape hanging off any edge', () => {
    const grid = createEmptyGrid(2, 2);
    assert.equal(fitsInGrid(grid, 2, lShape, 1, 0), false);
    assert.equal(fitsInGrid(grid, 2, lShape, 0, -1), false);
  });

  it('clears an item from the grid', () => {
    const grid = createEmptyGrid(2, 2);
    placeOnGrid(grid, 'inst_1', lShape, 0, 0);
    removeFromGrid(grid, 'inst_1');
    assert.deepEqual(grid, createEmptyGrid(2, 2));
  });
});

describe('rebuild', () => {
  const dagger = TEMPLATES.dagger;
  const placedAt = (row: number): ItemInstance => ({
    id: 'inst_1',
    templateId: dagger.id,
    rotation: 0,
    row,
    col: 0,
    stackCount: 1,
  });

  it('unplaces an item the grid shrank out from under, without mutating the input', () => {
    const instances = { inst_1: placedAt(20) };
    const { instances: rebuilt, unplacedIds } = buildInventoryGrids(instances, TEMPLATES, 5);
    assert.deepEqual(unplacedIds, ['inst_1']);
    assert.equal(rebuilt.inst_1.row, null);
    assert.equal(instances.inst_1.row, 20);
  });

  it('keeps an item that still fits', () => {
    const { grid, unplacedIds } = buildInventoryGrids({ inst_1: placedAt(2) }, TEMPLATES, 5);
    assert.deepEqual(unplacedIds, []);
    assert.equal(grid[2][0], 'inst_1');
  });
});

describe('weight and encumbrance', () => {
  const stackable = Object.values(TEMPLATES).find(item => item.stackSize === 20) as ItemTemplate;

  it('weighs a stack by unit weight', () => {
    const instances = {
      inst_1: { id: 'inst_1', templateId: stackable.id, rotation: 0, row: null, col: null, stackCount: 10 },
    };
    assert.equal(getTotalCarriedWeight(instances, TEMPLATES), 0.5);
  });

  it('is encumbered by an item reaching below row Str', () => {
    const instances = {
      inst_1: { id: 'inst_1', templateId: 'dagger', rotation: 0, row: 10, col: 0, stackCount: 1 },
    };
    assert.equal(getZoneEncumbranceLevel(instances, TEMPLATES, 10), 1);
    assert.equal(getZoneEncumbranceLevel(instances, TEMPLATES, 5), 2);
    assert.equal(getZoneEncumbranceLevel(instances, TEMPLATES, 11), 0);
  });

  it('finds the highest instance number', () =>
    assert.equal(
      getHighestInstanceNumber({ inst_3: {} as ItemInstance, inst_12: {} as ItemInstance, x: {} as ItemInstance }),
      12,
    ));
});
