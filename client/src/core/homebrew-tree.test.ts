// ─── homebrew-tree.test.ts ───
// The homebrew store's edits, tree and "Enabled for" targets against the root
// homebrew.js and homebrew-share.js, over random trees and random runs of edits.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { applySavePayload, createInitialAppState, type AppState } from './app-state.ts';
import { collectHomebrewFiles } from './homebrew-access.ts';
import {
  addHomebrewEntry,
  canMoveHomebrewNode,
  createHomebrewFolder,
  createHomebrewId,
  deleteHomebrewEntry,
  deleteHomebrewFolder,
  getHomebrewAccessSummary,
  getHomebrewAccessTargets,
  getHomebrewMoveTargets,
  getHomebrewTreeRows,
  moveHomebrewNode,
  renameHomebrewFolder,
  updateHomebrewEntry,
} from './homebrew-tree.ts';
import { createBlankHomebrew, normalizeHomebrew, type Homebrew } from './homebrew.ts';
import { buildItemCatalogue, type MagicItemRecord } from './item-catalogue.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const CASES = 300;
const DEFAULT_IDS = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  (JSON.parse(readSharedDataFile('magic-items.json')) as { items: MagicItemRecord[] }).items,
).ids;
const KINDS = ['class', 'subclass', 'species', 'feat', 'spell', 'item', 'background'] as const;
const CAMPAIGNS = ['ABCDEF', 'GHJKLM', 'NPQRST'];
const CHARACTERS = ['c_a', 'c_b', 'c_blank'];
const FOLDERS = ['hbf_1', 'hbf_2', 'hbf_3', 'hbf_4'];
const NAMES = ['Axe 2', 'axe 10', 'Axe 1', 'Élan', 'Zeal', 'bolt', ''];

const root = loadRootScripts(
  [
    'constants.js',
    'shapes.js',
    'helpers.js',
    'state.js',
    'grid.js',
    'items.js',
    'character-sheet.js',
    'characters.js',
    'campaign-settings.js',
    'campaigns.js',
    'homebrew.js',
    'homebrew-share.js',
    'party.js',
  ],
  { loadSlotConfig: () => {}, syncNextId: () => {}, registerEscapeLayer: () => {} },
);
evaluateInRootScope(
  root,
  `(() => {
    loadDefaultItems();
    onHomebrewChanged = () => {};
    _createHomebrewId = () => __nextId;
  })()`,
);

function runRoot<T>(expression: string, ...args: unknown[]): T {
  root.__args = args;
  return evaluateInRootScope<T>(root, expression);
}

// ─── RANDOM STORES ───

function pickTargets(random: Random) {
  return {
    campaigns: [...CAMPAIGNS, 'GONE'].filter(() => random() < 0.25),
    characters: [...CHARACTERS, 'c_gone'].filter(() => random() < 0.25),
  };
}

// A store whose folders never loop: each may only sit in one named before it.
function createRandomHomebrew(random: Random): Homebrew {
  const folderIds = FOLDERS.filter(() => random() < 0.7);
  const folders = Object.fromEntries(
    folderIds.map((id, i) => [
      id,
      { id, name: pick(random, NAMES), parentId: i && random() < 0.5 ? pick(random, folderIds.slice(0, i)) : null },
    ]),
  );
  const entries = Object.fromEntries(
    Array.from({ length: pickInt(random, 0, 6) }, (_, i) => `hb_${i}`).map(id => [
      id,
      { id, kind: pick(random, KINDS), name: pick(random, NAMES) },
    ]),
  );
  const keys = [...Object.keys(entries), 'item:custom_1', 'item:custom_2'];
  return normalizeHomebrew({
    entries,
    folders,
    placement: Object.fromEntries(
      keys.filter(() => folderIds.length && random() < 0.5).map(key => [key, pick(random, folderIds)]),
    ),
    enabled: Object.fromEntries(
      [...keys, ...folderIds].filter(() => random() < 0.4).map(key => [key, pickTargets(random)]),
    ),
  });
}

function createRandomState(random: Random): AppState {
  const customItem = (id: string) => ({ id, name: pick(random, NAMES), shape: [[1]] });
  const state = applySavePayload(createInitialAppState(), {
    version: 4,
    activeCharacterId: 'c_a',
    characters: Object.fromEntries(
      CHARACTERS.map(id => {
        const isBlank = id === 'c_blank';
        const ids = isBlank ? [] : ['custom_1', 'custom_2'].filter(() => random() < 0.6);
        return [
          id,
          {
            character: isBlank ? { id } : { id, name: `Hero ${id}`, race: 'Elf' },
            instances: {},
            db: Object.fromEntries(ids.map(itemId => [itemId, customItem(itemId)])),
          },
        ];
      }),
    ),
    campaigns: Object.fromEntries(
      CAMPAIGNS.filter(() => random() < 0.8).map((code, i) => [
        code,
        {
          code,
          name: random() < 0.7 ? `Table ${code}` : '',
          role: pick(random, ['gm', 'player']),
          characterId: pick(random, ['c_a', 'c_b', null]),
          lastPlayed: i,
          settings: random() < 0.5 ? { homebrew: { allowPlayerHomebrew: random() < 0.5 } } : null,
        },
      ]),
    ),
  });
  return { ...state, homebrew: createRandomHomebrew(random) };
}

function loadRootState(state: AppState): void {
  runRoot(
    `(() => {
      Object.assign(state, __args[0]);
      const custom = state.db;
      state.db = {};
      DEFAULT_ITEMS.forEach(t => { state.db[t.id] = t; });
      Object.assign(state.db, custom);
      homebrewOpenFolders = {};
    })()`,
    toPlainData({
      characters: state.characters,
      activeCharacterId: state.activeCharacterId,
      campaigns: state.campaigns,
      homebrew: state.homebrew,
      party: state.party,
      character: state.character,
      instances: state.instances,
      equipped: state.equipped,
      db: state.db,
    }),
  );
}

// ─── PARITY ───

describe('homebrew store parity with the root app', () => {
  it('makes the same store of any run of edits', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const state = createRandomState(random);
      loadRootState(state);
      let homebrew = state.homebrew;
      for (let step = 0; step < 12; step++) {
        const key = pick(random, [...Object.keys(homebrew.entries), ...FOLDERS, 'item:custom_1', 'hb_gone']);
        const folderId = pick(random, [...FOLDERS, null]);
        const id = `new_${step}`;
        const data = { name: pick(random, [...NAMES, undefined]), note: step };
        const kind = pick(random, KINDS);
        root.__nextId = id;
        const [ours, theirs]: [() => Homebrew, string] = pick(random, [
          [() => addHomebrewEntry(homebrew, id, kind, data), `addHomebrewEntry('${kind}', __args[0])`],
          [() => updateHomebrewEntry(homebrew, key, data), 'updateHomebrewEntry(__args[1], __args[0])'],
          [() => deleteHomebrewEntry(homebrew, key), 'deleteHomebrewEntry(__args[1])'],
          [() => moveHomebrewNode(homebrew, key, folderId), '_moveHomebrewNode(__args[1], __args[2])'],
          [
            () => createHomebrewFolder(homebrew, id, 'Box', homebrew.folders[folderId ?? ''] ? folderId : null),
            '_createHomebrewFolder("Box", state.homebrew.folders[__args[2]] ? __args[2] : null)',
          ],
          [() => renameHomebrewFolder(homebrew, key, 'Renamed'), '_renameHomebrewFolder(__args[1], "Renamed")'],
          [() => deleteHomebrewFolder(homebrew, key), '_deleteHomebrewFolder(__args[1])'],
        ]);
        const before = JSON.stringify(homebrew);
        const next = ours();
        assert.equal(JSON.stringify(homebrew), before, `seed ${seed}: the old store is left as it was`);
        homebrew = next;
        runRoot(theirs, toPlainData(data), key, folderId);
        assert.deepEqual(toPlainData(homebrew), toPlainData(runRoot('state.homebrew')), `seed ${seed}, step ${step}`);
      }
    }
  });

  it('allows the same moves, and lists only those', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const state = createRandomState(random);
      loadRootState(state);
      [...Object.keys(state.homebrew.entries), ...FOLDERS, 'item:custom_1'].forEach(key => {
        const allowed = [null, ...FOLDERS].filter(target => {
          const ours = canMoveHomebrewNode(state.homebrew, key, target);
          assert.equal(ours, runRoot('_canMoveHomebrewNode(__args[0], __args[1])', key, target), `seed ${seed} ${key}`);
          return ours;
        });
        const listed = getHomebrewMoveTargets(state.homebrew, key).map(target => target.id);
        assert.deepEqual(listed.sort(), allowed.sort(), `seed ${seed} ${key}`);
      });
    }
  });

  it('says the same of who a node is enabled for', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const state = createRandomState(createRandom(seed));
      loadRootState(state);
      const keys = [...Object.keys(state.homebrew.entries), ...Object.keys(state.homebrew.folders), 'item:custom_1'];
      keys.forEach(key => {
        const summary = getHomebrewAccessSummary(state, key).map(label => ({
          text: label.text,
          campaign: label.isCampaign,
          inherited: label.isInherited,
        }));
        assert.deepEqual(summary, toPlainData(runRoot('getHomebrewAccessSummary(__args[0])', key)), `seed ${seed}`);
      });

      const targets = getHomebrewAccessTargets(state, 'hb_none', DEFAULT_IDS);
      const strip = (list: typeof targets.campaigns) => list.map(({ id, name, detail }) => ({ id, name, detail }));
      assert.deepEqual(strip(targets.campaigns), toPlainData(runRoot('_getHomebrewCampaignTargets()')), `seed ${seed}`);
      assert.deepEqual(
        strip(targets.characters),
        toPlainData(runRoot('_getHomebrewCharacterTargets()')),
        `seed ${seed}`,
      );
    }
  });

  it('reads an id the root can have made', () => {
    assert.match(createHomebrewId('hb_'), /^hb_[a-z0-9]+_[a-z0-9]{1,5}$/);
  });
});

// ─── THE TREE AND THE PANEL ───

describe('the homebrew tree', () => {
  it('lists folders then files by name, and hides what a closed folder holds', () => {
    let homebrew = createBlankHomebrew();
    homebrew = createHomebrewFolder(homebrew, 'f_b', 'box 10');
    homebrew = createHomebrewFolder(homebrew, 'f_a', 'Box 2');
    homebrew = createHomebrewFolder(homebrew, 'f_in', 'Inner', 'f_a');
    homebrew = addHomebrewEntry(homebrew, 'hb_1', 'feat', { name: 'Zeal' });
    homebrew = addHomebrewEntry(homebrew, 'hb_2', 'spell', { name: 'bolt' });
    homebrew = addHomebrewEntry(homebrew, 'hb_3', 'spell', { name: 'Deep' });
    homebrew = moveHomebrewNode(homebrew, 'hb_3', 'f_in');
    const files = collectHomebrewFiles({ ...createInitialAppState(), homebrew }, DEFAULT_IDS);

    const closed = getHomebrewTreeRows(homebrew, files, {});
    assert.deepEqual(
      closed.map(row => row.key),
      ['f_a', 'f_b', 'hb_2', 'hb_1'],
    );
    assert.equal(closed[0].type === 'folder' && closed[0].fileCount, 1, 'counts files at any depth');

    const open = getHomebrewTreeRows(homebrew, files, { f_a: true, f_in: true });
    assert.deepEqual(
      open.map(row => `${row.depth}:${row.key}`),
      ['0:f_a', '1:f_in', '2:hb_3', '0:f_b', '0:hb_2', '0:hb_1'],
    );
  });

  it('locks a target a folder above gives, and names the folder', () => {
    const base = applySavePayload(createInitialAppState(), {
      version: 4,
      activeCharacterId: 'c_a',
      characters: { c_a: { character: { id: 'c_a', name: 'Wren', race: 'Elf' }, instances: {}, db: {} } },
    });
    let homebrew = createHomebrewFolder(createBlankHomebrew(), 'f', 'Shared');
    homebrew = addHomebrewEntry(homebrew, 'hb_1', 'feat', { name: 'Zeal' });
    homebrew = moveHomebrewNode(homebrew, 'hb_1', 'f');
    homebrew = { ...homebrew, enabled: { f: { campaigns: [], characters: ['c_a'] } } };
    const state = { ...base, homebrew };
    const [inherited] = getHomebrewAccessTargets(state, 'hb_1', DEFAULT_IDS).characters;
    assert.deepEqual(inherited, {
      id: 'c_a',
      name: 'Wren',
      detail: 'via Shared',
      isEnabled: true,
      isInherited: true,
    });
    const [own] = getHomebrewAccessTargets(state, 'f', DEFAULT_IDS).characters;
    assert.equal(own.isEnabled && !own.isInherited, true);
  });
});
