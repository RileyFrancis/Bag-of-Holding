// ─── dice.test.ts ───
// Rolls and chat lines against the root dice.js and chat.js: random roll specs
// rolled on both sides with one seeded random source, every formatter compared,
// rolls rebuilt from their chat payload, and the bubble feed over random logs.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { getBubbleDuration, getBubbleText, getNewChatBubbles, readChatMessages, type ChatBubble } from './chat.ts';
import {
  buildRollFromMessage,
  buildRollPayload,
  formatRollDetailLine,
  formatRollFormula,
  formatRollSentence,
  getDockRollSpec,
  getRollCritClass,
  getRollPairTotals,
  isRollPaired,
  normalizeDicePool,
  performRoll,
  type RollMode,
  type RollSpec,
} from './dice.ts';
import { DICE_FACES } from './rest.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';

const root = loadRootScripts(['constants.js', 'state.js', 'dice.js', 'chat.js'], {
  registerEscapeLayer: () => {},

  getOwnPlayerId: () => 'me',
});
// Drawing and posting are swapped out; the bubble feed records what it would pop.
evaluateInRootScope(
  root,
  `(() => {
    _showOwnRoll = () => {};
    _postRollToChat = () => {};
    noteRollForInitiative = () => {};
    _popTabBubble = (key, fields) => __popped.push({ key, fields });
    renderChat = () => {};
  })()`,
);

function runRoot<T>(expression: string, ...args: unknown[]): T {
  root.__args = args;
  return evaluateInRootScope<T>(root, expression);
}

// One seeded source drives both sides, so the same calls see the same numbers.
function seedRootRandom(seed: number): Random {
  const random = createRandom(seed);
  root.__random = random;
  runRoot('Math.random = __random');
  return random;
}

function createRandomSpec(random: Random): RollSpec {
  if (random() < 0.4) {
    const pool = Array.from({ length: pickInt(random, 1, 4) }, () => ({
      faces: random() < 0.9 ? pick(random, DICE_FACES) : pick(random, [3, 7, 0]),
      count: pickInt(random, 0, 25),
    }));
    return { pool, mod: pickInt(random, -40, 40), label: random() < 0.5 ? '' : 'Handful' };
  }
  return {
    label: pick(random, ['Arcana', 'Dexterity Save', '', 'Initiative']),
    faces: pick(random, DICE_FACES),
    count: pickInt(random, -2, 25),
    mod: pickInt(random, -120, 120),
    parts: [{ label: 'Strength', value: 2 }],
  };
}

describe('dice parity with the root app', () => {
  it('rolls, formats and rebuilds 2000 random rolls identically', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const random = seedRootRandom(seed);
      const spec = createRandomSpec(random);
      const mode = pick(random, ['normal', 'adv', 'dis', 'sideways'] as const) as RollMode;

      // The same seed from here on, for both rolls.
      const port = performRoll(spec, mode, createRandom(seed * 7));
      root.__random = createRandom(seed * 7);
      runRoot('Math.random = __random');
      const rootRoll = runRoot<Record<string, unknown> | null>(
        'performRoll({ ...__args[0], mode: __args[1] })',
        spec,
        mode,
      );
      if (!port || !rootRoll) {
        assert.equal(port, rootRoll, `seed ${seed}`);
        continue;
      }
      const { id: _id, ...rootFields } = rootRoll;
      assert.deepEqual(toPlainData(port), toPlainData(rootFields), `roll, seed ${seed}`);
      assert.equal(getRollCritClass(port), runRoot('getRollCritClass(__args[0])', rootRoll), `crit, seed ${seed}`);
      assert.equal(formatRollDetailLine(port), runRoot('formatRollDetailLine(__args[0])', rootRoll), `detail ${seed}`);
      assert.equal(formatRollSentence(port), runRoot('_formatRollSentence(__args[0])', rootRoll), `sentence ${seed}`);
      assert.equal(formatRollFormula(port), runRoot('_formatRollFormula(__args[0])', rootRoll), `formula ${seed}`);
      assert.equal(isRollPaired(port), runRoot('_isRollPaired(__args[0])', rootRoll), `paired ${seed}`);
      assert.deepEqual(
        getRollPairTotals(port),
        toPlainData(runRoot('_getRollPairTotals(__args[0])', rootRoll)),
        `pair ${seed}`,
      );

      // Round trip through the chat payload, as RTDB would hand it back.
      const message = toPlainData({ kind: 'roll', roll: buildRollPayload(port) });
      const rebuilt = buildRollFromMessage(message);
      const rootRebuilt = runRoot<Record<string, unknown>>('buildRollFromMessage(__args[0])', message);
      const { keptIndex: _kept, kind: _kind, ...portRebuilt } = rebuilt;
      assert.deepEqual(toPlainData(portRebuilt), toPlainData(rootRebuilt), `rebuilt, seed ${seed}`);
      assert.equal(formatRollDetailLine(rebuilt), runRoot('formatRollDetailLine(__args[0])', rootRebuilt));
    }
  });

  it('merges a dock handful as the root does', () => {
    const random = createRandom(3);
    for (let i = 0; i < 300; i++) {
      const pool = Array.from({ length: pickInt(random, 0, 6) }, () => ({
        faces: pick(random, [...DICE_FACES, 5, '20', 'x']),
        count: pick(random, [0, 1, 2, 30, '3', -1]),
      }));
      assert.deepEqual(normalizeDicePool(pool), toPlainData(runRoot('_normalizeDicePool(__args[0])', pool)));
    }
    assert.equal(getDockRollSpec([], 3), null);
    assert.deepEqual(
      getDockRollSpec(
        [
          { faces: 6, count: 2 },
          { faces: 20, count: 1 },
        ],
        45,
      ),
      {
        label: '1d20 + 2d6 + 30',
        pool: [
          { faces: 20, count: 1 },
          { faces: 6, count: 2 },
        ],
        mod: 30,
        parts: [{ label: 'Modifier', value: 30 }],
      },
    );
  });

  it('reads a roll without a payload pool as its first group', () => {
    const roll = buildRollFromMessage({ roll: { label: 'Old', total: 7, faces: 6, count: 2, dice: { 0: 3, 1: 4 } } });
    assert.deepEqual(roll.dice, [3, 4]);
    assert.equal(formatRollDetailLine(roll), '2d6 (3, 4)');
  });
});

// ─── CHAT ───

function createRandomLog(random: Random, start: number, length: number): Record<string, unknown> {
  const log: Record<string, unknown> = {};
  for (let i = 0; i < length; i++) {
    const id = `-N${String(start + i).padStart(5, '0')}`;
    const uid = pick(random, ['me', 'ada', 'bo', undefined]);
    const kind = pick(random, ['roll', 'cast', undefined, 'roll']);
    const text = pick(random, [
      'Hello',
      '',
      '   ',
      'A very long line '.repeat(pickInt(random, 1, 12)),
      'Line one\nline two',
      'Word'.repeat(40),
    ]);
    log[id] = {
      uid,
      name: pick(random, ['Ada', 'Bo', '']),
      text,
      at: 1000 + i,
      ...(kind ? { kind } : {}),
      ...(kind === 'roll' && random() < 0.8
        ? {
            roll: {
              label: 'Arcana',
              total: pickInt(random, 1, 30),
              faces: 20,
              count: 1,
              dice: [pickInt(random, 1, 20)],
              mode: pick(random, ['normal', 'adv']),
            },
          }
        : {}),
    };
  }
  return log;
}

describe('chat parity with the root app', () => {
  it('cuts bubble text and times bubbles as the root does', () => {
    const random = createRandom(11);
    for (let i = 0; i < 400; i++) {
      const words = Array.from({ length: pickInt(random, 0, 40) }, () =>
        pick(random, ['the', 'dragon', 'a', '!!', 'supercalifragilistic', '\n', '  ', 'end.', '-']),
      );
      const text = words.join(pick(random, [' ', '', '  ']));
      const port = getBubbleText(text);
      assert.equal(port, runRoot('_getTabBubbleText(__args[0])', text), JSON.stringify(text));
      const bubble: ChatBubble = { uid: 'a', name: 'A', text: port };
      assert.equal(getBubbleDuration(bubble), runRoot('_getTabBubbleDuration(__args[0])', { text: port }));
    }
  });

  it('pops the same bubbles for 200 random logs, never the backlog', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      root.__popped = [];
      runRoot('resetBubbleFeed()');
      let seen: Set<string> | null = null;
      let ported: ChatBubble[] = [];
      let log = createRandomLog(random, 0, pickInt(random, 0, 8));
      for (let step = 0; step < 4; step++) {
        const messages = readChatMessages(log);
        const result = getNewChatBubbles(seen, messages, 'me');
        seen = result.seenIds;
        ported = ported.concat(result.bubbles);
        root.__log = log;
        runRoot('noteBubbleFeed(Object.keys(__log).sort().map(id => ({ id, ...__log[id] })))');
        log = { ...log, ...createRandomLog(random, (step + 1) * 100, pickInt(random, 0, 5)) };
      }
      const rootPopped = (root.__popped as { key: string; fields: Record<string, unknown> }[]).map(p => ({
        key: p.key,
        fields: toPlainData(p.fields),
      }));
      const portPopped = ported.map(bubble => {
        const { uid, name: _name, ...fields } = bubble;
        return { key: uid === 'me' ? 'own' : (uid ?? undefined), fields: toPlainData(fields) };
      });
      assert.deepEqual(portPopped, rootPopped, `seed ${seed}`);
    }
  });
});
