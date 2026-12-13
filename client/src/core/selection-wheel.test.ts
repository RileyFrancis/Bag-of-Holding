// ─── selection-wheel.test.ts ───
// The selection wheel's ring layout, aiming and on-screen placement.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  getWheelAimedIndex,
  getWheelCenter,
  getWheelOptionOffset,
  getWheelRadius,
  WHEEL_BUBBLE_SIZE,
  WHEEL_DEADZONE,
} from './selection-wheel.ts';

describe('selection wheel layout', () => {
  it('puts the first option at twelve o’clock and goes clockwise', () => {
    const top = getWheelOptionOffset(0, 4, 100);
    const right = getWheelOptionOffset(1, 4, 100);
    assert.ok(Math.abs(top.x) < 1e-9 && Math.abs(top.y + 100) < 1e-9);
    assert.ok(Math.abs(right.x - 100) < 1e-9 && Math.abs(right.y) < 1e-9);
  });

  it('widens a crowded ring so neighbours never touch', () => {
    for (let count = 1; count <= 12; count++) {
      const radius = getWheelRadius(count);
      if (count < 2) continue;
      const a = getWheelOptionOffset(0, count, radius);
      const b = getWheelOptionOffset(1, count, radius);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= WHEEL_BUBBLE_SIZE, `count ${count}`);
    }
  });
});

describe('selection wheel aiming', () => {
  it('aims at nothing inside the deadzone, or with no options', () => {
    assert.equal(getWheelAimedIndex(0, 0, 3), null);
    assert.equal(getWheelAimedIndex(WHEEL_DEADZONE - 1, 0, 3), null);
    assert.equal(getWheelAimedIndex(0, -200, 0), null);
  });

  it('aims at the option nearest the drag’s direction', () => {
    assert.equal(getWheelAimedIndex(0, -80, 4), 0);
    assert.equal(getWheelAimedIndex(80, 0, 4), 1);
    assert.equal(getWheelAimedIndex(0, 80, 4), 2);
    assert.equal(getWheelAimedIndex(-80, 0, 4), 3);
    // Just left of straight up wraps round to the first option, not the last.
    assert.equal(getWheelAimedIndex(-10, -80, 4), 0);
  });

  it('aims a lone option from any direction', () => {
    assert.equal(getWheelAimedIndex(0, 80, 1), 0);
  });
});

describe('selection wheel placement', () => {
  const screen = { width: 400, height: 800 };

  it('centres on the press point when the ring fits', () => {
    assert.deepEqual(getWheelCenter({ x: 200, y: 400 }, screen, 80), { x: 200, y: 400 });
  });

  it('nudges a ring off the screen edge', () => {
    const center = getWheelCenter({ x: 5, y: 795 }, screen, 80);
    const reach = 80 + WHEEL_BUBBLE_SIZE / 2;
    assert.ok(center.x - reach >= 0 && center.y + reach <= screen.height);
  });

  it('centres on a surface too small for the ring', () => {
    assert.deepEqual(getWheelCenter({ x: 10, y: 10 }, { width: 100, height: 100 }, 80), { x: 50, y: 50 });
  });
});
