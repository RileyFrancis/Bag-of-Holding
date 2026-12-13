// ─── app-state.test.ts ───
// The roster ⇄ working copy bridge, checked against the root characters.js and
// persistence.js: random saves are applied, edited, committed and switched on both
// sides, and every save payload and working copy compared.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import {
  activateCharacter,
  applySavePayload,
  commitActiveCharacter,
  createInitialAppState,
  ensureCharacter,
  getCustomItemTemplates,
  getSavePayload,
  isLiveStateOwnCharacter,
  type AppState,
} from './app-state.ts';
import type { HomebrewEntry } from './homebrew.ts';
import { buildItemCatalogue, type MagicItemRecord } from './item-catalogue.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import {
  addCharacter,
  applyMetaToLiveCharacter,
  canSelectCharacter,
  deleteCharacter,
  describeCharacterClasses,
  dropUntouchedSlotsExcept,
  isUntouchedSlot,
  isWelcomeVisit,
  updateCharacterMeta,
} from './roster.ts';
import { createCharacterSlot } from './save-payload.ts';
import { createRandomPayload } from './test-support/random-saves.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const CATALOGUE = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  (JSON.parse(readSharedDataFile('magic-items.json')) as { items: MagicItemRecord[] }).items,
);
const DEFAULT_IDS = CATALOGUE.ids;
const SHADOWED_DEFAULT_ID = CATALOGUE.items[0].id;

// The roster scripts plus their save, homebrew and custom-item helpers. Load-time
// wiring is stubbed; so are loadSlotConfig() (equipment, stage 5) and syncNextId().
const ROOT_SCRIPTS = [
  'constants.js',
  'state.js',
  'items.js',
  'character-sheet.js',
  'characters.js',
  'campaign-settings.js',
  'campaigns.js',
  'homebrew.js',
  'homebrew-share.js',
  'party.js',
  'persistence.js',
];

const rootContext = loadRootScripts(ROOT_SCRIPTS, { loadSlotConfig: () => {}, syncNextId: () => {} });
const runInRoot = <T>(expression: string) => evaluateInRootScope<T>(rootContext, expression);
runInRoot('loadDefaultItems()'); // main.js does this at boot

// ─── RANDOM INPUTS ───

const TEMPLATE_IDS = ['custom_1', 'custom_2', 'hb_1', 'hb_2', SHADOWED_DEFAULT_ID];

function createRandomTemplate(random: Random, id: string): ItemTemplate {
  const template: Record<string, unknown> = { id, name: `Item ${id}`, shape: [[1]], weight: pickInt(random, 0, 5) };
  if (id.startsWith('hb_') || random() < 0.1) template._homebrew = true;
  return template as unknown as ItemTemplate;
}

// Gives each slot of a random save custom, shadowing and homebrew templates, some in use.
function addRandomItems(random: Random, payload: unknown): unknown {
  const characters = (payload as { characters?: unknown } | null)?.characters;
  if (!characters || typeof characters !== 'object') return payload;
  Object.values(characters).forEach(slot => {
    // Not an array: fields on one survive structuredClone but never a JSON save.
    if (!slot || typeof slot !== 'object' || Array.isArray(slot) || random() < 0.3) return;
    const fields = slot as Record<string, unknown>;
    const ids = TEMPLATE_IDS.filter(() => random() < 0.5);
    fields.db = Object.fromEntries(ids.map(id => [id, createRandomTemplate(random, id)]));
    const instances = Object.fromEntries(
      ids
        .filter(() => random() < 0.5)
        .map((templateId, i) => [
          `inst_${90 + i}`,
          { id: `inst_${90 + i}`, templateId, rotation: 0, row: null, col: null, stackCount: 1 },
        ]),
    );
    fields.instances = { ...(typeof fields.instances === 'object' ? fields.instances : {}), ...instances };
  });
  return payload;
}

function createRandomUsableItems(random: Random): HomebrewEntry[] {
  return ['hb_1', 'hb_3', 'custom_1']
    .filter(() => random() < 0.4)
    .map(id => ({ id, kind: 'item', name: `Brewed ${id}`, shape: [[1]], weight: 1 }) as unknown as HomebrewEntry);
}

// Removes what the root throws on, so both sides can load the save: a number as
// equipLayout (a string it spreads into characters) and a null instance. The port
// loads both (tested below).
function removeRootCrashes(payload: unknown): unknown {
  const characters = (payload as { characters?: unknown } | null)?.characters;
  // A version-1 save keeps its one character's fields at the top level.
  const slots = characters && typeof characters === 'object' ? Object.values(characters) : [payload];
  slots.forEach(slot => {
    const fields = slot as Record<string, unknown> | null;
    if (!fields || typeof fields !== 'object') return;
    if (fields.equipLayout && !Array.isArray(fields.equipLayout)) fields.equipLayout = [];
    const instances = fields.instances as Record<string, unknown> | null;
    if (!instances || typeof instances !== 'object') return;
    Object.keys(instances).forEach(id => {
      if (!instances[id]) delete instances[id];
    });
  });
  return payload;
}

type PartyCase = { active: boolean; role: 'gm' | 'player' | null; viewingPlayerId: string | null };

function createRandomParty(random: Random): PartyCase {
  if (random() < 0.6) return { active: false, role: null, viewingPlayerId: null };
  return {
    active: true,
    role: pick(random, ['gm', 'player'] as const),
    viewingPlayerId: random() < 0.5 ? null : 'uid_other',
  };
}

// An edit to the working copy, applied identically on both sides.
type LiveEdit = { name: string; addTemplateId: string | null; removeFirstInstance: boolean };

function createRandomEdit(random: Random): LiveEdit {
  return {
    name: pick(random, ['Edited', 'Unnamed Hero', 'Brand']),
    addTemplateId: random() < 0.5 ? pick(random, [...TEMPLATE_IDS, 'hb_3']) : null,
    removeFirstInstance: random() < 0.3,
  };
}

function applyEditToPort(state: AppState, edit: LiveEdit): AppState {
  const instances: Record<string, ItemInstance> = { ...state.instances };
  if (edit.removeFirstInstance) delete instances[Object.keys(instances)[0]];
  if (edit.addTemplateId) {
    instances.inst_500 = {
      id: 'inst_500',
      templateId: edit.addTemplateId,
      rotation: 0,
      row: null,
      col: null,
      stackCount: 1,
    };
  }
  return { ...state, character: { ...state.character, name: edit.name }, instances };
}

// A fresh instances object: after a commit the root's slot and working copy share
// one, and the root never edits a working copy that isn't yours in place.
const ROOT_EDIT = `(edit => {
  state.character = { ...state.character, name: edit.name };
  state.instances = { ...state.instances };
  if (edit.removeFirstInstance) delete state.instances[Object.keys(state.instances)[0]];
  if (edit.addTemplateId) {
    state.instances.inst_500 = { id: 'inst_500', templateId: edit.addTemplateId, rotation: 0, row: null, col: null, stackCount: 1 };
  }
})`;

// ─── COMPARING ───

// The root's save and working copy, as plain data.
function readRootSnapshot(): unknown {
  return JSON.parse(
    runInRoot<string>(`JSON.stringify({
    payload: buildSavePayload(),
    live: { character: state.character, instances: state.instances, equipped: state.equipped,
            equipLayout: state.equipLayout, customDb: getCustomDb() },
  })`),
  );
}

function readPortSnapshot(state: AppState): unknown {
  return toPlainData({
    payload: getSavePayload(state, DEFAULT_IDS),
    live: {
      character: state.character,
      instances: state.instances,
      equipped: state.equipped,
      equipLayout: state.equipLayout,
      customDb: getCustomItemTemplates(state.db, state.instances, DEFAULT_IDS),
    },
  });
}

// A placeholder minted on each side gets a different random id; name both alike.
function replaceId(snapshot: unknown, id: string | null): unknown {
  if (!id) return snapshot;
  return JSON.parse(JSON.stringify(snapshot).split(JSON.stringify(id)).join('"MINTED"'));
}

function assertSameAsRoot(label: string, seed: number, port: unknown, rootValue: unknown): void {
  if (isDeepStrictEqual(port, rootValue)) return;
  const portText = JSON.stringify(port);
  const rootText = String(JSON.stringify(rootValue));
  let at = 0;
  while (at < portText.length && portText[at] === rootText[at]) at++;
  const excerpt = (text: string) => text.slice(Math.max(0, at - 120), at + 200);
  assert.fail(`${label} differs for seed ${seed}\n  port: …${excerpt(portText)}\n  root: …${excerpt(rootText)}`);
}

function resetRoot(party: PartyCase, usable: HomebrewEntry[]): void {
  rootContext.__usable = usable;
  rootContext.__party = party;
  rootContext.getUsableHomebrewOfKind = (kind: string) => (kind === 'item' ? rootContext.__usable : []);
  runInRoot(`(() => {
    state.characters = {}; state.activeCharacterId = null; state.campaigns = {};
    state.homebrew = { entries: {}, folders: {}, placement: {}, enabled: {} };
    state.party.active = false; state.party.role = null; state.party.viewingPlayerId = null;
  })()`);
}

function setRootParty(party: PartyCase): void {
  rootContext.__party = party;
  runInRoot('Object.assign(state.party, __party)');
}

// ─── TESTS ───

describe('app state parity with the root app (seeded random saves)', () => {
  const CASES = 600;

  it(`applies, edits, commits and switches ${CASES} saves identically`, () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      // Through JSON, as every save is: no undefined values, no fields on arrays.
      const payload = toPlainData(addRandomItems(random, createRandomPayload(random)) ?? null);
      const usable = createRandomUsableItems(random);
      const party = createRandomParty(random);
      const edit = createRandomEdit(random);
      // A falsy save is ignored on both sides, leaving nothing to compare.
      if (!payload) continue;

      // Apply the save on both sides.
      resetRoot(party, usable);
      let port = applySavePayload(createInitialAppState(), removeRootCrashes(structuredClone(payload)), usable);
      rootContext.__payload = removeRootCrashes(structuredClone(payload));
      runInRoot('applySavePayload(__payload)');
      // An id the save never named was minted, differently on each side.
      const payloadText = JSON.stringify(payload);
      const readMinted = (id: string | null) => (id && !payloadText.includes(id) ? id : null);
      const mintedRoot = readMinted(runInRoot<string | null>('state.activeCharacterId'));
      const mintedPort = readMinted(port.activeCharacterId);
      // The root's buildSavePayload() commits as it builds, as saving does in the store.
      const compare = (label: string) => {
        assertSameAsRoot(
          label,
          seed,
          replaceId(readPortSnapshot(port), mintedPort),
          replaceId(readRootSnapshot(), mintedRoot),
        );
        port = commitActiveCharacter(port, DEFAULT_IDS);
      };
      compare('applied save');

      // Edit the working copy, possibly while it isn't ours, and commit.
      setRootParty(party);
      port = { ...port, party: { ...port.party, ...party } };
      assert.equal(isLiveStateOwnCharacter(port), runInRoot<boolean>('isLiveStateOwnCharacter()'), `own, seed ${seed}`);
      rootContext.__edit = edit;
      runInRoot(`${ROOT_EDIT}(__edit)`);
      port = applyEditToPort(port, edit);
      compare('edited and committed save');

      // Edit again, uncommitted, then switch to another character as activateCharacter() does.
      const otherId = Object.keys(port.characters).find(id => id !== port.activeCharacterId);
      if (!otherId) continue;
      const secondEdit = createRandomEdit(random);
      rootContext.__edit = secondEdit;
      runInRoot(`${ROOT_EDIT}(__edit)`);
      port = applyEditToPort(port, secondEdit);
      rootContext.__otherId = otherId;
      runInRoot('(commitActiveCharacter(), state.activeCharacterId = __otherId, loadActiveCharacterIntoLive())');
      port = activateCharacter(port, otherId, DEFAULT_IDS, usable);
      compare('switched character');
    }
  });
});

// ─── THE ROSTER ───

type RosterOp =
  | { kind: 'update'; id: string; meta: Record<string, unknown> }
  | { kind: 'applyLive'; meta: Record<string, unknown> }
  | { kind: 'create'; meta: Record<string, unknown> }
  | { kind: 'delete'; id: string };

function createRandomMeta(random: Random): Record<string, unknown> {
  return {
    name: pick(random, ['Ada', 'Unnamed Hero', 'Bo']),
    race: pick(random, ['', 'Elf', 'Dwarf']),
    classLevels: random() < 0.5 ? [] : [{ name: pick(random, ['Wizard', 'Fighter']), level: pickInt(random, 1, 9) }],
    ...(random() < 0.3 ? { abilities: { str: pickInt(random, 3, 20) } } : {}),
  };
}

function createRandomRosterOp(random: Random, ids: string[]): RosterOp {
  const id = pick(random, [...ids, 'c_missing']);
  const meta = createRandomMeta(random);
  return pick(random, [
    { kind: 'update', id, meta },
    { kind: 'applyLive', meta },
    // The id is fixed so both sides name the new character alike.
    { kind: 'create', meta: { ...meta, id: 'c_new' } },
    { kind: 'delete', id },
  ] as RosterOp[]);
}

function applyRosterOpToPort(state: AppState, op: RosterOp, usable: HomebrewEntry[]): AppState {
  switch (op.kind) {
    case 'update':
      return updateCharacterMeta(state, op.id, op.meta);
    case 'applyLive':
      return applyMetaToLiveCharacter(state, op.meta);
    case 'create': {
      const added = addCharacter(state, op.meta);
      return dropUntouchedSlotsExcept(added.state, added.id, DEFAULT_IDS);
    }
    case 'delete':
      return deleteCharacter(state, op.id, usable);
  }
}

const ROOT_ROSTER_OP = `(op => {
  if (op.kind === 'update') updateCharacterMeta(op.id, op.meta);
  else if (op.kind === 'applyLive') applyMetaToLiveCharacter(op.meta);
  else if (op.kind === 'create') dropUntouchedSlotsExcept(createCharacter(op.meta));
  else _deleteCharacter(op.id);
})`;

describe('roster parity with the root app (seeded random saves)', () => {
  const CASES = 400;
  // Redraws and saves do nothing here; the snapshot reads the state directly.
  [
    'renderLiveCharacter',
    'scheduleSaveAndSync',
    'renderHomeScreen',
    'rebuildGrid',
    'updateWeightDisplay',
    'syncCharacterViewUI',
  ].forEach(name => {
    rootContext[name] = () => {};
  });

  it(`judges placeholders and edits the roster the same way on ${CASES} saves`, () => {
    let placeholders = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed + 10000);
      const payload = toPlainData(addRandomItems(random, createRandomPayload(random)) ?? null);
      const usable = createRandomUsableItems(random);
      const party = createRandomParty(random);
      if (!payload) continue;

      resetRoot(party, usable);
      rootContext.__payload = removeRootCrashes(structuredClone(payload));
      runInRoot('applySavePayload(__payload)');
      let port = applySavePayload(createInitialAppState(), removeRootCrashes(structuredClone(payload)), usable);
      setRootParty(party);
      port = { ...port, party: { ...port.party, ...party } };
      if (random() < 0.4) {
        // A blank roster entry next to the others: the placeholder a delete mints.
        runInRoot(
          "state.characters.c_blank = { character: { ...createBlankCharacterMeta(), id: 'c_blank' }, instances: {}, equipped: {}, equipLayout: [], db: {} }",
        );
        port = { ...port, characters: { ...port.characters, c_blank: createCharacterSlot({ id: 'c_blank' }) } };
      }

      const at = (what: string) => `${what}, seed ${seed}`;
      // Paired by position: a placeholder minted on each side has its own random id.
      Object.values(port.characters).forEach((slot, i) => {
        rootContext.__index = i;
        const theirs = runInRoot<boolean>('isUntouchedSlot(Object.values(state.characters)[__index])');
        assert.equal(isUntouchedSlot(port, slot, DEFAULT_IDS), theirs, at(`untouched ${slot.character.id}`));
        if (theirs) placeholders++;
        assert.equal(
          describeCharacterClasses(slot.character),
          runInRoot<string>('describeCharacterClasses(Object.values(state.characters)[__index].character)'),
          at('classes'),
        );
      });
      assert.equal(isWelcomeVisit(port, DEFAULT_IDS), runInRoot<boolean>('isWelcomeVisit()'), at('welcome'));
      assert.equal(canSelectCharacter(port), runInRoot<boolean>('canSelectCharacter()'), at('selectable'));

      const op = createRandomRosterOp(random, Object.keys(port.characters));
      // The root's id for the same slot, by position, since minted ids differ.
      const rootIds = runInRoot<string[]>('Object.keys(state.characters)');
      const index = 'id' in op ? Object.keys(port.characters).indexOf(op.id) : -1;
      rootContext.__op = toPlainData(index >= 0 ? { ...op, id: rootIds[index] } : op);
      runInRoot(`${ROOT_ROSTER_OP}(__op)`);
      port = applyRosterOpToPort(port, op, usable);
      // A delete may mint a placeholder, with a different random id on each side.
      const payloadText = JSON.stringify(payload) + 'c_new c_blank';
      const readMinted = (id: string | null) => (id && !payloadText.includes(id) ? id : null);
      assertSameAsRoot(
        `after ${op.kind}`,
        seed,
        replaceId(readPortSnapshot(port), readMinted(port.activeCharacterId)),
        replaceId(readRootSnapshot(), readMinted(runInRoot<string | null>('state.activeCharacterId'))),
      );
    }
    assert.ok(placeholders > 20, `${placeholders} placeholders judged`);
  });
});

describe('the working copy bridge', () => {
  const slotPayload = {
    activeCharacterId: 'c_a',
    characters: {
      c_a: { character: { id: 'c_a', name: 'Ada' }, instances: {}, db: {} },
      c_b: { character: { id: 'c_b', name: 'Bo' }, instances: {}, db: {} },
    },
  };

  it('never writes someone else’s sheet into the active slot', () => {
    const state = applySavePayload(createInitialAppState(), slotPayload);
    const viewing: AppState = {
      ...state,
      character: { ...state.character, name: 'Their sheet' },
      party: { ...state.party, active: true, role: 'player', viewingPlayerId: 'uid_x' },
    };
    assert.equal(commitActiveCharacter(viewing, DEFAULT_IDS), viewing);
    assert.equal(getSavePayload(viewing, DEFAULT_IDS).characters.c_a.character.name, 'Ada');
  });

  it('falls back to the first character when the active one is gone', () => {
    const state = applySavePayload(createInitialAppState(), slotPayload);
    const fallen = ensureCharacter({ ...state, activeCharacterId: 'c_gone' });
    assert.equal(fallen.activeCharacterId, 'c_a');
    assert.equal(fallen.character.name, 'Ada');
  });

  it('commits under the active id, whatever id the working copy carries', () => {
    const state = applySavePayload(createInitialAppState(), slotPayload);
    const committed = commitActiveCharacter({ ...state, character: { ...state.character, id: 'stray' } }, DEFAULT_IDS);
    assert.equal(committed.characters.c_a.character.id, 'c_a');
  });

  it('mints one placeholder for an empty roster and keeps it on reapply', () => {
    const state = ensureCharacter(createInitialAppState());
    assert.equal(Object.keys(state.characters).length, 1);
    assert.equal(state.character.id, state.activeCharacterId);
    assert.equal(ensureCharacter(state), state);
  });

  it('loads a malformed equipLayout as empty and a null instance next to homebrew', () => {
    const state = applySavePayload(createInitialAppState(), {
      activeCharacterId: 'c_a',
      characters: {
        c_a: {
          character: { id: 'c_a' },
          equipLayout: 7,
          instances: { inst_1: null },
          db: { hb_1: { id: 'hb_1', name: 'Brew', _homebrew: true } },
        },
      },
    });
    assert.deepEqual(state.equipLayout, []);
    assert.deepEqual(state.db, {});
    assert.deepEqual(getSavePayload(state, DEFAULT_IDS).characters.c_a.db, {});
  });

  it('does not change the state it is given', () => {
    const state = applySavePayload(createInitialAppState(), slotPayload);
    const frozen = JSON.stringify(state);
    activateCharacter(applySavePayload(state, slotPayload), 'c_b', DEFAULT_IDS);
    commitActiveCharacter({ ...state, character: { ...state.character, name: 'X' } }, DEFAULT_IDS);
    assert.equal(JSON.stringify(state), frozen);
  });
});
