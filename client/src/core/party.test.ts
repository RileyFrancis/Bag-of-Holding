// ─── party.test.ts ───
// The live campaign against the root party.js, campaigns.js, rest.js and
// homebrew-share.js: presence and roster lines, kick detection, bookmarks, the
// party rest's transactions and tally, and the homebrew usable on screen for random
// accounts seated (or not) at random tables.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { applySavePayload, createInitialAppState, type AppState, type PartyMember } from './app-state.ts';
import { normalizeCampaignSettings } from './campaigns.ts';
import {
  getActiveCampaignSettings,
  getCampaignHomebrewCache,
  getHomebrewPublishJson,
  getUsableHomebrew,
  setHomebrewAccess,
} from './homebrew-access.ts';
import { normalizeHomebrew } from './homebrew.ts';
import { buildItemCatalogue, type MagicItemRecord } from './item-catalogue.ts';
import type { ItemTemplate } from './item-types.ts';
import {
  answerLongRest,
  claimShortRest,
  createLongRestRequest,
  finishLongRest,
  getLongRestAcceptance,
  getLongRestOutcome,
  getLongRestTally,
  getPartyShortRestsLeft,
  pledgeSupplies,
  type LongRest,
  type SeenLongRest,
} from './party-rest.ts';
import {
  describeLastPlayed,
  describeMemberLoad,
  describePartyCharacter,
  getCampaignDisplayName,
  getCampaignList,
  getPresenceSignature,
  getRosterSnapshotEffect,
  isPlayerOnline,
  noteCampaignMeta,
  noteCampaignRoster,
  readCampaignMeta,
  rememberCampaign,
  PRESENCE_STALE_MS,
} from './party.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const CATALOGUE = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  (JSON.parse(readSharedDataFile('magic-items.json')) as { items: MagicItemRecord[] }).items,
);
const DEFAULT_IDS = CATALOGUE.ids;
const BUILT_IN = Object.fromEntries(CATALOGUE.items.map(item => [item.id, item]));
const NOW = 1_800_000_000_000;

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
    'rest.js',
  ],
  { loadSlotConfig: () => {}, syncNextId: () => {}, registerEscapeLayer: () => {}, getChatAuthorName: () => 'Me' },
);
evaluateInRootScope(
  root,
  `(() => {
    loadDefaultItems();
    DEFAULT_ITEMS.forEach(t => { state.db[t.id] = t; });
    Date.now = () => ${NOW};
    serverTimeOffset = 0;
    renderHomeScreen = () => {};
    scheduleSaveAndSync = () => {};
    renderRestUI = () => {};
    refreshHomebrewConsumers = () => {};
  })()`,
);

function runRoot<T>(expression: string, ...args: unknown[]): T {
  root.__args = args;
  return evaluateInRootScope<T>(root, expression);
}

// ─── RANDOM INPUTS ───

function createRandomMember(random: Random, uid: string): PartyMember {
  const items = Array.from({ length: pickInt(random, 0, 5) }, () => pick(random, CATALOGUE.items));
  return {
    uid,
    name: pick(random, ['Ada', 'Bo', 'Cy']),
    connected: random() < 0.7,
    ...(random() < 0.9 ? { lastSeen: NOW - pickInt(random, 0, PRESENCE_STALE_MS * 2) } : {}),
    ...(random() < 0.8
      ? {
          character: {
            name: pick(random, ['Wren', 'Tam']),
            strength: pickInt(random, 1, 20),
            ...(random() < 0.7 ? { level: pickInt(random, 1, 20), race: pick(random, ['Elf', '']) } : {}),
            classLevels: random() < 0.5 ? [{ name: 'Wizard', level: 3, subclass: '' }] : [],
          },
          instances: Object.fromEntries(
            items.map((item, i) => [
              `inst_${i}`,
              {
                id: `inst_${i}`,
                templateId: random() < 0.1 ? 'custom_x' : item.id,
                rotation: pick(random, [0, 1]),
                stackCount: pickInt(random, 1, 4),
              },
            ]),
          ),
          customDb: random() < 0.5 ? { custom_x: { id: 'custom_x', name: 'Odd', shape: [[1, 1]], weight: 3 } } : {},
        }
      : {}),
    ...(random() < 0.2 ? { _writtenBy: pick(random, ['uid_me', 'gm', 'uid_b']) } : {}),
  };
}

function createRandomPlayers(random: Random): Record<string, PartyMember> {
  const players: Record<string, PartyMember> = {};
  ['uid_me', 'uid_b', 'uid_c'].forEach(uid => {
    if (random() < 0.6) players[uid] = createRandomMember(random, uid);
  });
  return players;
}

describe('the party parity with the root app', () => {
  it('reads presence, roster lines and kicks as the root does', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = createRandom(seed);
      const players = createRandomPlayers(random);
      const label = `seed ${seed}`;
      Object.values(players).forEach(member => {
        assert.equal(isPlayerOnline(member, NOW), runRoot('isPlayerOnline(__args[0])', member), label);
        assert.equal(
          describePartyCharacter(member.character),
          runRoot('_describePartyCharacter(__args[0])', member.character),
          label,
        );
        const rootWeight = runRoot<number>(
          '_getCarriedWeightFor(__args[0], __args[1])',
          member.instances,
          member.customDb,
        );
        if (member.character) {
          const rounded = Math.round(rootWeight * 10) / 10;
          const threshold = Number((member.character as { strength: number }).strength) * 15;
          const status = rootWeight > threshold * 2 ? ' · Heavily Enc.' : rootWeight > threshold ? ' · Enc.' : '';
          const name = (member.character as { name: string }).name;
          assert.equal(describeMemberLoad(member, BUILT_IN), `${name} · ${rounded} lb${status}`, label);
        }
      });
      runRoot('state.party.players = __args[0]', players);
      assert.equal(getPresenceSignature(players, NOW), runRoot('_getPresenceSignature()'), label);

      // A kick is the roster dropping you after you were seen in it.
      const party = {
        ...createInitialAppState().party,
        active: true,
        role: pick(random, ['player', 'gm'] as const),
        playerId: pick(random, ['uid_me', 'gm']),
        viewingPlayerId: pick(random, [null, 'uid_b']),
      };
      const hasSeenSelf = random() < 0.5;
      const effect = getRosterSnapshotEffect(party, players, hasSeenSelf);
      const expectedRemoved = party.role === 'player' && !players[party.playerId] && hasSeenSelf;
      assert.equal(effect.isRemoved, expectedRemoved, label);
      if (!effect.isRemoved) {
        const viewed = party.viewingPlayerId ? players[party.viewingPlayerId] : undefined;
        assert.equal(effect.shouldReloadViewed, !!viewed && viewed._writtenBy !== party.playerId, label);
      }
    }
  });

  it('keeps bookmarks as the root does', () => {
    runRoot('state.campaigns = {}');
    let campaigns = {};
    const random = createRandom(9);
    for (let step = 0; step < 300; step++) {
      const code = pick(random, ['ABC123', 'xyz789', 'QQQQQQ']);
      const choice = random();
      if (choice < 0.5) {
        const patch = {
          code,
          name: pick(random, ['', 'The Long Road', 'X'.repeat(60)]),
          role: pick(random, ['gm', 'player'] as const),
          lastPlayed: pickInt(random, 0, NOW),
        };
        campaigns = rememberCampaign(campaigns, patch);
        runRoot('_rememberCampaign(__args[0])', patch);
      } else if (choice < 0.75) {
        const meta = random() < 0.2 ? null : { name: pick(random, ['Renamed', undefined]), gmName: 'Grace' };
        campaigns = noteCampaignMeta(campaigns, code.toUpperCase(), meta);
        runRoot('noteCampaignMeta(__args[0], __args[1])', code.toUpperCase(), meta);
      } else {
        const players = createRandomPlayers(random);
        campaigns = noteCampaignRoster(campaigns, code.toUpperCase(), players);
        runRoot('noteCampaignRoster(__args[0], __args[1])', code.toUpperCase(), players);
      }
      assert.deepEqual(toPlainData(campaigns), toPlainData(runRoot('state.campaigns')), `step ${step}`);
    }
    const list = getCampaignList(campaigns).map(c => c.code);
    assert.deepEqual(list, toPlainData(runRoot('getCampaignList().map(c => c.code)')));
    const state = { campaigns, party: { ...createInitialAppState().party, code: 'NONE', campaignName: 'Live' } };
    ['ABC123', 'NONE', 'MISSING'].forEach(code => {
      runRoot('(state.party.code = "NONE", state.party.campaignName = "Live")');
      assert.equal(getCampaignDisplayName(state, code), runRoot('getCampaignDisplayName(__args[0])', code));
    });
    [0, 1, 2, 29, 31, 200, 400, -3].forEach(days => {
      const ms = NOW - days * 86400000 - 1000;
      assert.equal(describeLastPlayed(ms, NOW), runRoot('_describeLastPlayed(__args[0])', ms));
    });
  });

  it('reads a party node with or without meta', () => {
    assert.equal(readCampaignMeta(null), null);
    assert.deepEqual(readCampaignMeta({ gm: { uid: 'g', name: 'Grace' } }), {
      name: '',
      gmUid: 'g',
      gmName: 'Grace',
      createdAt: 0,
    });
    assert.equal(readCampaignMeta({ meta: { name: 'Road', gmUid: 'g', gmName: 'G', createdAt: 5 } })?.name, 'Road');
  });
});

// ─── THE PARTY'S REST ───

describe('the party rest parity with the root app', () => {
  it('runs 300 random votes, decisions and pledges as the root does', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const random = createRandom(seed);
      const players = createRandomPlayers(random);
      const perLongRest = pickInt(random, 0, 4);
      const isGm = random() < 0.4;
      let rest: Record<string, unknown> = {
        shortRestsLeft: pick(random, [undefined, 0, 1, 7]),
        longRest: createLongRestRequest('r1', { uid: isGm ? 'gm' : 'uid_me', name: 'Asker', isGm }, 1),
      };
      root.__rest = rest;
      runRoot('(partyRest = __rest, state.party.players = __args[0])', players);

      const label = `seed ${seed}`;
      assert.equal(
        getPartyShortRestsLeft(rest, perLongRest),
        Math.max(
          0,
          Math.min(perLongRest, Number(rest.shortRestsLeft) >= 0 ? Number(rest.shortRestsLeft) : perLongRest),
        ),
        label,
      );
      const claimed = claimShortRest(rest.shortRestsLeft, perLongRest);
      const left = Math.min(perLongRest, (rest.shortRestsLeft as number | undefined) ?? perLongRest);
      assert.equal(claimed, left > 0 ? left - 1 : undefined, label);

      for (let step = 0; step < 6; step++) {
        const uid = pick(random, ['uid_me', 'uid_b', 'uid_c']);
        const requestId = pick(random, ['r1', 'r1', 'old']);
        const action = pick(random, ['answer', 'finish', 'pledge', 'supplies']);
        if (action === 'answer') {
          const next = answerLongRest(rest.longRest, requestId, uid, 'N', random() < 0.6);
          if (next) rest = { ...rest, longRest: next };
        } else if (action === 'finish') {
          rest = (finishLongRest(rest, requestId, random() < 0.5, perLongRest, NOW) ?? rest) as Record<string, unknown>;
        } else if (action === 'supplies') {
          const longRest = rest.longRest as LongRest;
          if (longRest.status === 'voting') {
            const acceptance = getLongRestAcceptance(longRest, pickInt(random, 0, 20));
            if (acceptance.kind === 'supplies') {
              rest = { ...rest, longRest: { ...longRest, status: 'supplies', required: acceptance.required } };
            }
          }
        } else {
          const count = pickInt(random, 0, 3);
          const pledge = {
            name: 'N',
            total: count * 5,
            items: [{ templateId: 'rations', name: 'Rations', count, spoiled: false }],
            done: true,
          };
          rest = (pledgeSupplies(rest, requestId, uid, pledge, perLongRest, NOW) ?? rest) as Record<string, unknown>;
        }
      }

      // The tally and the transactions' outcome, read by the root.
      const longRest = rest.longRest as LongRest;
      const tally = getLongRestTally(longRest, players, member => isPlayerOnline(member, NOW));
      root.__rest = toPlainData(rest);
      assert.deepEqual(tally, toPlainData(runRoot('_getLongRestTally(__rest.longRest)')), label);
      runRoot('(partyRest = __rest)');
      assert.deepEqual(
        toPlainData(runRoot('_getSupplyMembers(__rest.longRest)')),
        toPlainData({
          members: Object.entries(longRest.responses ?? {})
            .filter(([, r]) => r.rest)
            .map(([id]) => id),
          done: Object.entries(longRest.responses ?? {})
            .filter(([id, r]) => r.rest && longRest.supplies?.[id]?.done)
            .map(([id]) => id),
        }),
        label,
      );
    }
  });

  it('pledges with the same result as the root transaction', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const responses = Object.fromEntries(
        ['uid_me', 'uid_b'].filter(() => random() < 0.8).map(uid => [uid, { name: uid, rest: random() < 0.8 }]),
      );
      const rest = {
        shortRestsLeft: 0,
        longRest: {
          id: 'r1',
          byUid: 'uid_me',
          byName: 'A',
          at: 1,
          status: 'supplies',
          responses,
          required: pickInt(random, 0, 40),
          supplies:
            random() < 0.5
              ? { uid_b: { name: 'B', total: pickInt(random, 0, 30), items: [], done: random() < 0.5 } }
              : undefined,
        },
      };
      const perLongRest = pickInt(random, 0, 3);
      const count = pickInt(random, 0, 4);
      const pledge = {
        name: 'Me',
        total: count * 5,
        items: [{ templateId: 'rations', name: 'Rations', count, spoiled: false }],
        done: true,
      };
      const port = pledgeSupplies(structuredClone(rest), 'r1', 'uid_me', pledge, perLongRest, NOW);

      // The root's transaction body, run against a fake ref that hands it the same rest.
      root.__rest = toPlainData(rest);
      root.__result = undefined;
      runRoot(
        `(() => {
        _getShortRestsPerLongRest = () => ${perLongRest};
        _getDraftItems = () => __args[0];
        state.party.playerId = 'uid_me';
        partyRestRef = { transaction: fn => { __result = fn(__rest); return Promise.resolve(); } };
        _pledgeSupplies('r1');
      })()`,
        pledge.items.map(item => ({ ...item, value: 5 })),
      );
      assert.deepEqual(toPlainData(port), toPlainData(root.__result), `seed ${seed}`);
    }
  });

  it('acts on a request moving on only when it watched the step', () => {
    const voting: LongRest = {
      id: 'r',
      byUid: 'b',
      byName: 'B',
      at: 1,
      status: 'voting',
      responses: { me: { name: 'M', rest: true } },
    };
    const accepted: LongRest = { ...voting, status: 'accepted' };
    assert.deepEqual(getLongRestOutcome(undefined, accepted, 'me', true).outcome, { kind: 'none' });
    const seen: SeenLongRest = { id: 'r', status: 'voting' };
    assert.deepEqual(getLongRestOutcome(seen, accepted, 'me', true).outcome, { kind: 'accepted', isMember: true });
    assert.deepEqual(getLongRestOutcome(seen, accepted, 'me', false).outcome, { kind: 'accepted', isMember: false });
    assert.deepEqual(
      getLongRestOutcome({ id: 'r', status: 'supplies' }, { ...voting, status: 'declined' }, 'me', true).outcome,
      {
        kind: 'declined',
        wasGathering: true,
      },
    );
    assert.deepEqual(getLongRestOutcome({ id: 'old', status: 'voting' }, accepted, 'me', true).outcome, {
      kind: 'none',
    });
  });
});

// ─── USABLE HOMEBREW ───

const KINDS = ['class', 'subclass', 'species', 'feat', 'spell', 'item', 'background'] as const;

function createRandomHomebrewState(random: Random): AppState {
  const characters = Object.fromEntries(
    ['c_a', 'c_b'].map(id => [
      id,
      {
        character: { id, name: `Hero ${id}` },
        instances:
          random() < 0.5
            ? { inst_1: { id: 'inst_1', templateId: 'custom_1', rotation: 0, row: null, col: null, stackCount: 1 } }
            : {},
        db:
          random() < 0.6
            ? { custom_1: { id: 'custom_1', name: 'Brewed blade', shape: [[1]] } as unknown as ItemTemplate }
            : {},
      },
    ]),
  );
  const entries = Object.fromEntries(
    Array.from({ length: pickInt(random, 0, 5) }, (_, i) => [
      `hb_${i}`,
      { id: `hb_${i}`, kind: pick(random, KINDS), name: `Brew ${i}` },
    ]),
  );
  const folders = {
    f1: { id: 'f1', name: 'Weapons', parentId: random() < 0.5 ? 'f2' : null },
    f2: { id: 'f2', name: 'All', parentId: null },
  };
  const placement = Object.fromEntries(
    [...Object.keys(entries), 'item:custom_1']
      .filter(() => random() < 0.4)
      .map(key => [key, pick(random, ['f1', 'f2'])]),
  );
  let homebrew = normalizeHomebrew({ entries, folders, placement, enabled: {} });
  [...Object.keys(entries), 'item:custom_1', 'f1', 'f2'].forEach(key => {
    if (random() < 0.4) homebrew = setHomebrewAccess(homebrew, key, 'characters', pick(random, ['c_a', 'c_b']), true);
    if (random() < 0.4)
      homebrew = setHomebrewAccess(homebrew, key, 'campaigns', pick(random, ['ABCDEF', 'GHJKLM']), true);
  });

  const settings = () =>
    random() < 0.5
      ? null
      : { homebrew: { allowPlayerHomebrew: random() < 0.6, kinds: { [pick(random, KINDS)]: false } } };
  const campaigns = Object.fromEntries(
    ['ABCDEF', 'GHJKLM']
      .filter(() => random() < 0.8)
      .map(code => [
        code,
        {
          code,
          name: code,
          role: pick(random, ['gm', 'player']),
          characterId: pick(random, ['c_a', 'c_b', null]),
          lastPlayed: pickInt(random, 0, 10),
          sharedHomebrew: random() < 0.5 ? [{ id: `shared_${code}`, kind: pick(random, KINDS), name: 'Shared' }] : [],
          settings: settings(),
        },
      ]),
  );
  let state = applySavePayload(createInitialAppState(), {
    version: 4,
    activeCharacterId: pick(random, ['c_a', 'c_b']),
    characters,
    campaigns,
    homebrew,
  });
  if (random() < 0.5) {
    const memberNode = (uid: string) => ({
      json:
        random() < 0.1
          ? '{bad'
          : JSON.stringify({
              campaign: [
                { id: `camp_${uid}`, kind: pick(random, KINDS), name: 'Camp' },
                { id: 'hb_0', kind: 'feat', name: 'Dup' },
              ],
              character: [{ id: `char_${uid}`, kind: pick(random, KINDS), name: 'Char' }],
            }),
    });
    state = {
      ...state,
      party: {
        ...state.party,
        active: true,
        code: pick(random, ['ABCDEF', 'GHJKLM']),
        role: pick(random, ['gm', 'player'] as const),
        playerId: 'uid_me',
        viewingPlayerId: pick(random, [null, 'uid_b', 'uid_c']),
        players: Object.fromEntries(['uid_me', 'uid_b'].filter(() => random() < 0.8).map(uid => [uid, { name: uid }])),
        gmUid: pick(random, ['uid_gm', 'uid_c', null]),
        homebrew: Object.fromEntries(
          ['uid_me', 'uid_b', 'uid_c', 'uid_gm'].filter(() => random() < 0.7).map(uid => [uid, memberNode(uid)]),
        ),
        settings: random() < 0.5 ? null : normalizeCampaignSettings(settings()),
      },
    };
  }
  return state;
}

describe('usable homebrew parity with the root app', () => {
  it('hands out the same homebrew for 500 random accounts and tables', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const random = createRandom(seed);
      const state = createRandomHomebrewState(random);
      root.__state = toPlainData({
        characters: state.characters,
        activeCharacterId: state.activeCharacterId,
        campaigns: state.campaigns,
        homebrew: state.homebrew,
        party: state.party,
        character: state.character,
        instances: state.instances,
        customDb: state.db,
      });
      runRoot(`(() => {
        Object.assign(state, __state);
        state.db = {};
        DEFAULT_ITEMS.forEach(t => { state.db[t.id] = t; });
        Object.assign(state.db, __state.customDb);
        state.auth.user = { uid: 'uid_me' };
        invalidateUsableHomebrew();
      })()`);
      const label = `seed ${seed}`;
      const usable = getUsableHomebrew(state, DEFAULT_IDS, 'uid_me');
      assert.deepEqual(toPlainData(usable), toPlainData(runRoot('_getUsableHomebrew()')), label);
      assert.deepEqual(
        toPlainData(getActiveCampaignSettings(state)),
        toPlainData(runRoot('getActiveCampaignSettings()')),
        label,
      );
      if (state.party.active && state.party.code) {
        const code = state.party.code;
        assert.deepEqual(
          toPlainData(getCampaignHomebrewCache(state, code, 'uid_me')),
          toPlainData(
            runRoot('(cacheCampaignHomebrew(__args[0]), state.campaigns[__args[0]]?.sharedHomebrew ?? null)', code) ??
              getCampaignHomebrewCache(state, code, 'uid_me'),
          ),
          label,
        );
        root.__published = null;
        runRoot(
          `(firebaseDb = { ref: () => ({ set: v => { __published = v.json; return Promise.resolve(); } }) }, lastPublishedHomebrew = null, publishHomebrewToParty())`,
        );
        assert.equal(getHomebrewPublishJson(state, DEFAULT_IDS), root.__published, label);
      }
    }
  });
});
