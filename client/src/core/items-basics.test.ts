// ─── items-basics.test.ts ───
// Shapes, stacking, costs and legacy id migration.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { formatCost, hasCost, normalizeCost, parseCostText } from './cost.ts';
import { getCurrentTemplateId, migrateInstanceTemplateIds } from './legacy-item-ids.ts';
import { getBottomRightFilledCell, getRotatedShape, getShapeCells, getShapeWeight, normalizeShape } from './shapes.ts';
import { formatWeight, getItemStackSize, getItemUnitWeight, isStackable } from './stacking.ts';

describe('shapes', () => {
  const lShape = [
    [1, 0],
    [1, 1],
  ];

  it('weighs one pound per filled cell', () => assert.equal(getShapeWeight(lShape), 3));
  it('rotates clockwise', () =>
    assert.deepEqual(getRotatedShape(lShape, 1), [
      [1, 1],
      [1, 0],
    ]));
  it('returns to the start after four turns', () => assert.deepEqual(getRotatedShape(lShape, 4), lShape));
  it('lists filled cells from an offset', () =>
    assert.deepEqual(getShapeCells(lShape, 2, 3), [
      { row: 2, col: 3 },
      { row: 3, col: 3 },
      { row: 3, col: 4 },
    ]));
  it('trims empty borders', () =>
    assert.deepEqual(
      normalizeShape([
        [0, 0, 0],
        [0, 1, 0],
      ]),
      [[1]],
    ));
  it('turns an empty shape into [[0]]', () => assert.deepEqual(normalizeShape([[0, 0]]), [[0]]));
  it('finds the bottom-right filled cell', () =>
    assert.deepEqual(
      getBottomRightFilledCell([
        [1, 1],
        [1, 0],
      ]),
      { row: 1, col: 0 },
    ));
});

describe('stacking', () => {
  it('reads stackSize', () => assert.equal(getItemStackSize({ stackSize: 20 }), 20));
  it('translates an old stackable + weightEach pair', () =>
    assert.equal(getItemStackSize({ stackable: true, weightEach: 0.05 }), 20));
  it('treats a missing template as one per cell', () => {
    assert.equal(getItemStackSize(undefined), 1);
    assert.equal(isStackable(undefined), false);
  });
  it('weighs a unit as 1 / stackSize', () => assert.equal(getItemUnitWeight({ stackSize: 4 }), 0.25));
  it('formats weights without float noise', () => assert.equal(formatWeight(1 / 3), '0.333'));
});

describe('costs', () => {
  it('reads a plain number as gold', () => assert.equal(parseCostText('15').gp, 15));
  it('adds up mixed coins', () =>
    assert.deepEqual(parseCostText('1gp 5sp 2gp'), { cp: 0, sp: 5, ep: 0, gp: 3, pp: 0 }));
  it('normalizes a bare saved number', () => assert.equal(normalizeCost(7).gp, 7));
  it('formats largest coin first', () => assert.equal(formatCost({ gp: 1, sp: 5 }), '1 gp 5 sp'));
  it('formats nothing as a dash', () => assert.equal(formatCost(null), '—'));
  it('knows a free item has no cost', () => assert.equal(hasCost({ gp: 0 }), false));
});

describe('legacy item ids', () => {
  it('maps a row number to its slug', () => assert.equal(getCurrentTemplateId('7'), 'dagger'));
  it('maps an old variant to its magic item', () =>
    assert.equal(getCurrentTemplateId('27v1'), 'weapon-1-2-or-3~2@longsword'));
  it('leaves a current id alone', () => assert.equal(getCurrentTemplateId('longsword'), 'longsword'));
  it('never matches inherited object keys', () => assert.equal(getCurrentTemplateId('constructor'), 'constructor'));

  it('migrates a whole instance map without mutating it', () => {
    const saved = {
      inst_1: { id: 'inst_1', templateId: '6', rotation: 0, row: 0, col: 0, stackCount: 1 },
      inst_2: { id: 'inst_2', templateId: 'rope', rotation: 0, row: null, col: null, stackCount: 1 },
    };
    const migrated = migrateInstanceTemplateIds(saved);
    assert.equal(migrated?.inst_1?.templateId, 'club');
    assert.equal(migrated?.inst_2, saved.inst_2);
    assert.equal(saved.inst_1.templateId, '6');
  });
});
