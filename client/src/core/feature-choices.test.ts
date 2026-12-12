// ─── feature-choices.test.ts ───
// Making and undoing picks: +1s land in `abilities` and come back off, a granted
// feat's own picks and grants go with it, and Strength changes are reported.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createBlankCharacterMeta } from './character.ts';
import type { GrantableSlot } from './effects.ts';
import {
  applyAbilityPicks,
  clearFeatureChoice,
  getAsiSummary,
  getFeatureChoice,
  removeHandAddedFeat,
  takeFeat,
  writeFeatureChoice,
} from './feature-choices.ts';

function createSlot(): GrantableSlot {
  const character = createBlankCharacterMeta('Tess');
  character.abilities = { str: 15, dex: 10, con: 14, int: 10, wis: 10, cha: 10 };
  return { character, instances: {}, equipped: {} };
}

describe('reading a feature choice', () => {
  it('reads options, ASIs, feat grants and a feat +1', () => {
    assert.deepEqual(
      getFeatureChoice({
        id: 'x',
        name: 'Ability Score Improvement',
        level: 4,
        description: '',
        unlocks: [],
        options: [],
        owned: true,
      }),
      {
        kind: 'asi',
        allowsFeat: true,
      },
    );
    const style = getFeatureChoice({
      id: 'x',
      name: 'Fighting Style',
      level: 1,
      description: 'You gain a Fighting Style feat of your choice, or another feat of your choice.',
      unlocks: [],
      options: [],
      owned: true,
    });
    assert.deepEqual(style, { kind: 'feat', category: 'fighting-style', isAnyCategory: true });
    const prose =
      'You gain one of the following options.\n\n**Protector.** Guard.\n\n- **Thaumaturge:** Magic.\n\nAfter.';
    assert.deepEqual(
      getFeatureChoice({ id: 'x', name: 'Order', level: 1, description: prose, unlocks: [], options: [], owned: true }),
      {
        kind: 'options',
        options: ['Protector', 'Thaumaturge'],
      },
    );
    assert.equal(getAsiSummary(['wis', 'wis']), '+2 Wisdom');
    assert.equal(getAsiSummary(['str', 'con']), '+1 Strength, +1 Constitution');
  });
});

describe('making and undoing picks', () => {
  it('adds an ASI to the scores and takes it back off', () => {
    const picked = applyAbilityPicks(createSlot(), 'class:asi4', ['str', 'str']);
    assert.equal(picked.touchesStrength, true);
    assert.equal(picked.slot.character.abilities.str, 17);
    assert.deepEqual(picked.slot.character.featureChoices['class:asi4'], { abilities: ['str', 'str'] });

    const cleared = clearFeatureChoice(picked.slot, 'class:asi4');
    assert.equal(cleared.touchesStrength, true);
    assert.equal(cleared.slot.character.abilities.str, 15);
    assert.equal('class:asi4' in cleared.slot.character.featureChoices, false);
  });

  it('reports no Strength change for other scores, and ignores a key with no pick', () => {
    const picked = applyAbilityPicks(createSlot(), 'class:asi4', ['con', 'dex']);
    assert.equal(picked.touchesStrength, false);
    assert.equal(clearFeatureChoice(picked.slot, 'class:asi4').touchesStrength, false);
    const slot = createSlot();
    assert.equal(clearFeatureChoice(slot, 'class:none').slot, slot);
  });

  it("undoes a granted feat's own +1 with it", () => {
    let slot = takeFeat(createSlot(), 'hb_grit', 'class:asi4', 'unused').slot;
    assert.deepEqual(slot.character.featureChoices['class:asi4'], { feat: 'hb_grit' });
    slot = applyAbilityPicks(slot, 'feat:class:asi4', ['str']).slot;
    assert.equal(slot.character.abilities.str, 16);

    const cleared = clearFeatureChoice(slot, 'class:asi4');
    assert.equal(cleared.touchesStrength, true);
    assert.equal(cleared.slot.character.abilities.str, 15);
    assert.deepEqual(cleared.slot.character.featureChoices, {});
  });

  it('replaces what a card granted before when a new feat is taken', () => {
    let slot = takeFeat(createSlot(), 'hb_grit', 'class:asi4', 'unused').slot;
    slot = applyAbilityPicks(slot, 'feat:class:asi4', ['con']).slot;
    slot = takeFeat(slot, 'alert', 'class:asi4', 'unused').slot;
    assert.equal(slot.character.abilities.con, 14);
    assert.deepEqual(slot.character.featureChoices, { 'class:asi4': { feat: 'alert' } });
  });

  it('adds and removes a hand-added feat with its picks', () => {
    let slot = takeFeat(createSlot(), 'hb_grit', null, 'h1').slot;
    assert.deepEqual(slot.character.feats, [{ key: 'h1', id: 'hb_grit' }]);
    slot = applyAbilityPicks(slot, 'feat:h1', ['str']).slot;
    const removed = removeHandAddedFeat(slot, 'h1');
    assert.equal(removed.touchesStrength, true);
    assert.deepEqual(removed.slot.character.feats, []);
    assert.equal(removed.slot.character.abilities.str, 15);
  });

  it('writes an option pick as is, and deletes it with null', () => {
    const slot = writeFeatureChoice(createSlot(), 'species:x', 'Giant');
    assert.equal(slot.character.featureChoices['species:x'], 'Giant');
    assert.deepEqual(writeFeatureChoice(slot, 'species:x', null).character.featureChoices, {});
  });
});
