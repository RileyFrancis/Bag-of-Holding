// ─── save-payload.test.ts ───
// Every save the root app can read must read identically here: hand-written cases
// for each save version, then seeded random malformed payloads against the root code.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { normalizeCampaigns, parseCampaignSettingsNode } from './campaigns.ts';
import { createBlankCharacterMeta, normalizeCharacterMeta } from './character.ts';
import { normalizeHomebrew } from './homebrew.ts';
import {
  buildSavePayload,
  createCloudSaveRecord,
  describeSavePayload,
  normalizeSavePayload,
  parseCloudSaveRecord,
  readSavePayload,
} from './save-payload.ts';
import { createRandomCharacter, createRandomPayload } from './test-support/random-saves.ts';
import { createRandom } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';

type RootSaveFunctions = {
  normalizeSavePayload: (data: unknown) => unknown;
  describeSavePayload: (data: unknown) => string;
  normalizeCampaigns: (raw: unknown) => unknown;
  normalizeHomebrew: (raw: unknown) => unknown;
  _normalizeCharacterMeta: (meta: unknown, id?: string) => unknown;
};

const ROOT_SAVE_SCRIPTS = [
  'constants.js',
  'items.js',
  'character-sheet.js',
  'characters.js',
  'campaign-settings.js',
  'campaigns.js',
  'homebrew.js',
];

const root = loadRootScripts(ROOT_SAVE_SCRIPTS) as unknown as RootSaveFunctions;

// Fails with the seed and the first differing part, never a diff of the whole payload.
function assertSameAsRoot(label: string, seed: number, port: unknown, rootValue: unknown): void {
  const portData = toPlainData(port);
  const rootData = toPlainData(rootValue);
  if (isDeepStrictEqual(portData, rootData)) return;
  const clip = (value: unknown) => String(JSON.stringify(value)).slice(0, 400);
  assert.fail(`${label} differs for seed ${seed}\n  port: ${clip(portData)}\n  root: ${clip(rootData)}`);
}

describe('save reading parity with the root app (seeded random payloads)', () => {
  const CASES = 1500;

  // A save without a character id gets a minted one on both sides; pin the clock
  // and the random source in both realms so the ids agree.
  it(`normalizes ${CASES} payloads identically`, () => {
    mock.method(Math, 'random', () => 0.5);
    mock.method(Date, 'now', () => 1_000_000);
    evaluateInRootScope(root as never, '(Math.random = () => 0.5, Date.now = () => 1_000_000)');
    for (let seed = 1; seed <= CASES; seed++) {
      const payload = createRandomPayload(createRandom(seed));
      assertSameAsRoot('normalizeSavePayload', seed, normalizeSavePayload(payload), root.normalizeSavePayload(payload));
      assertSameAsRoot('describeSavePayload', seed, describeSavePayload(payload), root.describeSavePayload(payload));
      const fields = (payload ?? {}) as Record<string, unknown>;
      assertSameAsRoot(
        'normalizeCampaigns',
        seed,
        normalizeCampaigns(fields.campaigns),
        root.normalizeCampaigns(fields.campaigns),
      );
      assertSameAsRoot(
        'normalizeHomebrew',
        seed,
        normalizeHomebrew(fields.homebrew),
        root.normalizeHomebrew(fields.homebrew),
      );
    }
  });

  it('keeps character meta key order identical (placeholder detection compares JSON text)', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const character = createRandomCharacter(createRandom(seed), 'c_x');
      assert.equal(
        JSON.stringify(normalizeCharacterMeta(character, 'c_x')),
        JSON.stringify(root._normalizeCharacterMeta(character, 'c_x')),
        `seed ${seed}`,
      );
    }
  });
});

describe('save versions', () => {
  it('folds a v1 single-character save into a roster', () => {
    const { characters, activeCharacterId } = normalizeSavePayload({
      character: { id: 'c_old', name: 'Bree', strength: 14 },
      instances: { inst_1: { id: 'inst_1', templateId: '7', rotation: 0, row: 0, col: 0, stackCount: 1 } },
    });
    assert.equal(activeCharacterId, 'c_old');
    assert.equal(characters.c_old.character.abilities.str, 14);
    assert.equal(characters.c_old.instances.inst_1.templateId, 'dagger');
  });

  it('falls back to the first character when the active id names nobody', () => {
    const { activeCharacterId } = normalizeSavePayload({ activeCharacterId: 'gone', characters: { c_1: {}, c_2: {} } });
    assert.equal(activeCharacterId, 'c_1');
  });

  it('reads an empty or garbage save as an empty roster', () => {
    assert.deepEqual(normalizeSavePayload(null), { characters: {}, activeCharacterId: null });
    assert.deepEqual(normalizeSavePayload('nonsense'), { characters: {}, activeCharacterId: null });
  });

  it('gives a pre-v3 save empty campaigns and homebrew', () => {
    const save = readSavePayload({ characters: { c_1: {} }, activeCharacterId: 'c_1' });
    assert.deepEqual(save.campaigns, {});
    assert.deepEqual(save.homebrew, { entries: {}, folders: {}, placement: {}, enabled: {} });
  });
});

describe('character meta', () => {
  it('splits an old multiclass total, first class taking the remainder', () => {
    const meta = normalizeCharacterMeta({ classes: 'Fighter/Wizard', level: 5, subclass: 'Champion' }, 'c');
    assert.deepEqual(meta.classLevels, [
      { name: 'Fighter', level: 4, subclass: 'Champion' },
      { name: 'Wizard', level: 1, subclass: '' },
    ]);
    assert.equal(meta.level, 5);
  });

  it('merges a class taken twice and caps the level at 20', () => {
    const meta = normalizeCharacterMeta(
      {
        classLevels: [
          { name: 'Rogue', level: 15 },
          { name: 'rogue ', level: 9 },
        ],
      },
      'c',
    );
    assert.deepEqual(meta.classLevels, [{ name: 'Rogue', level: 20, subclass: '' }]);
  });

  it('keeps a zero ability score and clamps above 30', () => {
    const meta = normalizeCharacterMeta({ abilities: { str: 0, dex: 45 } }, 'c');
    assert.equal(meta.abilities.str, 0);
    assert.equal(meta.abilities.dex, 30);
    assert.equal(meta.strength, 0);
  });

  it('keeps a skin-toned emoji whole and drops a short colour', () => {
    const meta = normalizeCharacterMeta({ icon: { emoji: '👍🏽👍', color: '#abc' } }, 'c');
    assert.deepEqual(meta.icon, { emoji: '👍🏽', color: '' });
  });

  it('mints an id for a blank character', () => assert.match(createBlankCharacterMeta().id, /^c_/));
});

describe('cloud record', () => {
  it('round-trips a payload', () => {
    const payload = buildSavePayload(readSavePayload({ characters: { c_1: {} }, activeCharacterId: 'c_1' }));
    const record = createCloudSaveRecord(payload, 'client-1', 1000);
    assert.equal(record.updatedBy, 'client-1');
    const parsed = parseCloudSaveRecord(record);
    assert.ok(parsed.isReadable);
    assert.deepEqual(parsed.payload, toPlainData(payload));
  });

  it('flags a record it cannot parse', () => assert.equal(parseCloudSaveRecord({ json: '{oops' }).isReadable, false));

  it('reads a settings node, or defaults when it will not parse', () => {
    assert.equal(
      parseCampaignSettingsNode({ json: '{"progression":{"mode":"milestone"}}' }).progression.mode,
      'milestone',
    );
    assert.equal(parseCampaignSettingsNode({ json: 'oops' }).progression.mode, 'xp');
  });
});
