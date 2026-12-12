// ─── effects.test.ts ───
// How tags and saved picks turn into effects: the root tools/test-effects.js
// cases (the spec), plus the item grant and undo edits.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createBlankCharacterMeta } from './character.ts';
import {
  applyDueItemGrants,
  applyStatEffects,
  collectTagEffects,
  getTagChoiceFingerprint,
  isEffectKeyUnder,
  removeGrantedItemsUnder,
  type Effect,
  type EffectSource,
  type GrantableSlot,
  type GrantedSourceLookup,
} from './effects.ts';
import { undoTagGrantsUnder } from './feature-choices.ts';
import { addHomebrewToGameData, buildDefaultGameData, type GameData } from './game-data.ts';
import type { ItemTemplate } from './item-types.ts';
import { parseTagString, type TagNode } from './tags.ts';

const source = (description: string, cardKey = 'species:hb_t'): EffectSource => ({
  cardKey,
  label: 'Test Trait',
  description,
});
const fpOf = (text: string) =>
  getTagChoiceFingerprint(parseTagString(text).children.find(n => n.type === 'tag') as TagNode);
const strip = (effects: Effect[]) => effects.map(({ label, cardKey, ...rest }) => rest);

// ─── THE ROOT SPEC ───

describe('plain effects', () => {
  it('collects stat and prof effects, keyed by child index', () => {
    const r = collectTagEffects(
      [source('You gain /stat{op: add, stat: str, value: 1} and /prof{what: @skill:arcana, level: expertise}.')],
      {},
    );
    assert.deepEqual(strip(r.effects), [
      { key: 'species:hb_t:1', kind: 'stat', stat: 'str', op: 'add', value: 1, max: null },
      { key: 'species:hb_t:3', kind: 'prof', refKind: 'skill', id: 'arcana', level: 2 },
    ]);
    assert.equal(r.effects[0].label, 'Test Trait');
  });

  it('reads grant fields', () => {
    const r = collectTagEffects(
      [source('/grant{what: @item:rope, count: 2} /grant{what: @spell:mending, prepared: always}')],
      {},
    );
    assert.equal(r.effects.length, 2);
    assert.ok(r.effects[0].kind === 'grant' && r.effects[0].count === 2);
    assert.ok(r.effects[1].kind === 'grant' && r.effects[1].prepared === 'always');
  });

  it('treats a bare ref in prose as a link, and a tag with problems as nothing', () => {
    assert.equal(collectTagEffects([source('A bare @spell:mending in prose does nothing.')], {}).effects.length, 0);
    const r = collectTagEffects([source('/stat{op: add, stat: str} /choice{count: 1, options: []}')], {});
    assert.equal(r.effects.length, 0);
    assert.deepEqual(r.choices, {});
  });
});

describe('choices', () => {
  const CHOICE = '/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, @spell:mending]}';
  const KEY = 'species:hb_t:0';

  it('leaves an unpicked choice open, doing nothing', () => {
    const r = collectTagEffects([source(CHOICE)], {});
    assert.equal(r.choices[KEY]?.status, 'open');
    assert.equal(r.effects.length, 0);
  });

  it('applies a full pick under the option key', () => {
    const r = collectTagEffects([source(CHOICE)], { [KEY]: { picks: [0], fp: fpOf(CHOICE) } });
    assert.equal(r.choices[KEY].status, 'made');
    assert.deepEqual(strip(r.effects), [
      { key: `${KEY}.0`, kind: 'stat', stat: 'str', op: 'add', value: 1, max: null },
    ]);
  });

  it('reads a bare ref option as a grant or a proficiency', () => {
    const granted = collectTagEffects([source(CHOICE)], { [KEY]: { picks: [1], fp: fpOf(CHOICE) } }).effects[0];
    assert.ok(granted?.kind === 'grant' && granted.refKind === 'spell' && granted.id === 'mending');

    const text = '/choice{count: 2, options: [@skill:arcana, @skill:history, @skill:nature]}';
    const r = collectTagEffects([source(text)], { [KEY]: { picks: [2], fp: fpOf(text) } });
    assert.equal(r.choices[KEY].status, 'partial');
    assert.ok(r.effects[0]?.kind === 'prof' && r.effects[0].id === 'nature' && r.effects[0].level === 1);
  });

  it('makes a pick under another fingerprint stale', () => {
    const r = collectTagEffects([source(CHOICE)], { [KEY]: { picks: [0], fp: 'elsewhere' } });
    assert.equal(r.choices[KEY].status, 'stale');
    assert.equal(r.effects.length, 0);
    assert.notEqual(fpOf(CHOICE.replace('value: 1', 'value: 2')), fpOf(CHOICE));
    assert.notEqual(fpOf(CHOICE.replace('count: 1', 'count: 2')), fpOf(CHOICE));
  });

  it('trims picks to valid indexes and the count', () => {
    const r = collectTagEffects([source(CHOICE)], { [KEY]: { picks: [0, 1, 7, 'x'], fp: fpOf(CHOICE) } });
    assert.deepEqual(r.choices[KEY].picks, [0]);
  });

  it('opens a nested choice only under its picked option', () => {
    const text =
      '/choice{count: 1, options: [/choice{count: 1, options: [@spell:light, @spell:mending]}, /stat{op: add, stat: dex, value: 1}]}';
    const nestedText = '/choice{count: 1, options: [@spell:light, @spell:mending]}';
    const saved: Record<string, unknown> = { [KEY]: { picks: [0], fp: fpOf(text) } };
    let r = collectTagEffects([source(text)], saved);
    assert.equal(r.choices[`${KEY}.0`]?.status, 'open');
    assert.equal(r.effects.length, 0);

    saved[`${KEY}.0`] = { picks: [1], fp: fpOf(nestedText) };
    r = collectTagEffects([source(text)], saved);
    assert.equal(r.effects[0]?.key, `${KEY}.0.1`);
    assert.ok(r.effects[0].kind === 'grant' && r.effects[0].id === 'mending');

    r = collectTagEffects([source(text)], { [KEY]: { picks: [1], fp: fpOf(text) }, [`${KEY}.0`]: saved[`${KEY}.0`] });
    assert.equal(r.choices[`${KEY}.0`], undefined);
  });
});

describe('granted sources', () => {
  const feats: Record<string, string> = {
    tough: '/stat{op: add, stat: hp-max, value: 2}',
    loop: '/grant{what: @feat:loop}',
  };
  const getGranted: GrantedSourceLookup = effect =>
    effect.refKind === 'feat' && feats[effect.id]
      ? { cardKey: `feat:${effect.key}`, label: effect.id, description: feats[effect.id] }
      : null;

  it('walks a granted feat as its own source under feat:<grant key>', () => {
    const r = collectTagEffects([source('/grant{what: @feat:tough}')], {}, getGranted);
    assert.equal(r.grantedSources.length, 1);
    assert.ok(r.effects.some(e => e.key === 'feat:species:hb_t:0:0' && e.kind === 'stat' && e.stat === 'hp-max'));
  });

  it('stops a feat granting itself at once', () => {
    assert.equal(collectTagEffects([source('/grant{what: @feat:loop}')], {}, getGranted).grantedSources.length, 1);
  });
});

describe('stat arithmetic', () => {
  const e = (op: string, value: number, max: number | null = null) => ({ op, value, max, label: 'X' });

  it('adds, subtracts, caps and sets', () => {
    assert.equal(applyStatEffects(15, [e('add', 1)]).total, 16);
    assert.equal(applyStatEffects(15, [e('subtract', 2)]).total, 13);
    assert.equal(applyStatEffects(19, [e('add', 2, 20)]).total, 20);
    assert.equal(applyStatEffects(22, [e('add', 1, 20)]).total, 22);
    assert.equal(applyStatEffects(15, [e('set', 19)]).total, 19);
    assert.equal(applyStatEffects(20, [e('set', 19)]).total, 20);
    assert.equal(applyStatEffects(29, [e('add', 5)], { min: 0, max: 30 }).total, 30);
    assert.deepEqual(applyStatEffects(15, [e('add', 1), e('set', 19)]).lines, ['+1 X', 'Becomes 19 · X']);
  });
});

describe('key prefixes', () => {
  it('nests options, tags and granted cards under their prefix', () => {
    assert.ok(isEffectKeyUnder('class:x:0.1', 'class:x:0.1'));
    assert.ok(isEffectKeyUnder('class:x:0.1.2', 'class:x:0.1'));
    assert.ok(!isEffectKeyUnder('class:x:0.10', 'class:x:0.1'));
    assert.ok(!isEffectKeyUnder('class:x:1', 'class:x:0'));
    assert.ok(isEffectKeyUnder('feat:class:x:0.1', 'class:x:0.1'));
    assert.ok(isEffectKeyUnder('feat:class:x:0.1:3.0', 'class:x:0.1'));
    assert.ok(isEffectKeyUnder('feat:class:asi:0', 'feat:class:asi'));
    assert.ok(!isEffectKeyUnder('class:asi', 'feat:class:asi'));
  });
});

// ─── ITEM GRANTS ───

const ROPE = { id: 'rope', name: 'Rope', shape: [[1]], stackSize: 3 } as ItemTemplate;
const BAG = {
  id: 'bag',
  name: 'Bag',
  shape: [[1]],
  container: true,
  containerRows: 2,
  containerCols: 2,
} as ItemTemplate;

// A homebrew background granting rope and a bag, on a character who has it.
function createGrantingSlot(): { slot: GrantableSlot; data: GameData } {
  const data = addHomebrewToGameData(
    buildDefaultGameData({ classes: {}, species: {}, feats: {}, spells: {}, spellSlots: {}, statuses: {} }),
    [
      {
        kind: 'background',
        id: 'hb_bg',
        name: 'Sailor',
        description: '/grant{what: @item:rope, count: 7} /grant{what: @item:bag}',
      },
    ],
  );
  const character = { ...createBlankCharacterMeta('Tess'), background: 'sailor' };
  return { slot: { character, instances: {}, equipped: {} }, data };
}

describe('item grants', () => {
  const templates = { rope: ROPE, bag: BAG };

  it('drops each due grant once, split into stacks, into the stash', () => {
    const { slot, data } = createGrantingSlot();
    const granted = applyDueItemGrants(slot, data, templates)!;
    const instances = Object.values(granted.instances);
    assert.deepEqual(
      instances.filter(i => i.templateId === 'rope').map(i => i.stackCount),
      [3, 3, 1],
    );
    assert.ok(instances.every(i => i.row === null && i.col === null && i.grantedBy?.startsWith('background:hb_bg:')));
    assert.deepEqual(granted.character.grantLedger, { 'background:hb_bg:0': true, 'background:hb_bg:2': true });
    assert.equal(applyDueItemGrants(granted, data, templates), null, 'the ledger stops a second grant');
  });

  it('never grants an abstract family header, or a template that is gone', () => {
    const { slot, data } = createGrantingSlot();
    assert.equal(applyDueItemGrants(slot, data, { rope: { ...ROPE, abstract: true } as ItemTemplate }), null);
  });

  it('takes back what is left of a grant on undo, unequipping it and freeing its contents', () => {
    const { slot, data } = createGrantingSlot();
    const granted = applyDueItemGrants(slot, data, templates)!;
    const bagId = Object.values(granted.instances).find(i => i.templateId === 'bag')!.id;
    const withContents: GrantableSlot = {
      ...granted,
      instances: {
        ...granted.instances,
        inst_99: { id: 'inst_99', templateId: 'rope', rotation: 0, row: 0, col: 0, stackCount: 1, containerId: bagId },
      },
      equipped: { back: bagId },
    };

    const undone = undoTagGrantsUnder(withContents, 'background:hb_bg:2').slot;
    assert.equal(undone.instances[bagId], undefined);
    assert.deepEqual(undone.equipped, {});
    assert.deepEqual(
      { containerId: undone.instances.inst_99.containerId, row: undone.instances.inst_99.row },
      { containerId: null, row: null },
    );
    assert.deepEqual(undone.character.grantLedger, { 'background:hb_bg:0': true });
    assert.equal(removeGrantedItemsUnder(undone, 'background:hb_bg:2'), null);
  });
});
