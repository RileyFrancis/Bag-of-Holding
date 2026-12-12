// ─── random-saves.ts ───
// Test-only: seeded random save payloads of every version, often malformed, for
// checking save reading and the roster against the root app.
import { pick } from './random.ts';

// Values a malformed save might hold anywhere, including either side of every clamp.
export const ODD_VALUES: unknown[] = [
  undefined,
  null,
  '',
  'x',
  ' Fighter ',
  'wizard',
  '7',
  '3.9',
  '-4',
  '99',
  0,
  1,
  -3,
  2.6,
  40,
  1e9,
  NaN,
  true,
  false,
  [],
  ['a'],
  {},
  { a: 1 },
  '👍🏽 hi',
  '🇨🇦',
  '#A1B2C3',
  '#abc',
  'gm',
  'player',
  'percent',
  'milestone',
  'rolled',
  'spell',
  'class',
  'Cleric/Fighter',
  'Rogue, Bard',
  // Either side of every clamp: levels, ability scores, percentages, supplies.
  20,
  21,
  30,
  31,
  100,
  101,
  999,
  1000,
  'A name well past the forty-character limit!',
];

function maybe(random: () => number, value: () => unknown): unknown {
  return random() < 0.5 ? value() : pick(random, ODD_VALUES);
}

function createRandomClassLevels(random: () => number): unknown {
  return Array.from({ length: Math.floor(random() * 4) }, () =>
    random() < 0.2
      ? pick(random, ODD_VALUES)
      : {
          name: maybe(random, () => pick(random, ['Fighter', 'fighter ', 'Wizard', ''])),
          level: pick(random, ODD_VALUES),
          subclass: pick(random, ODD_VALUES),
        },
  );
}

// A character meta with a random, often malformed, subset of its fields.
export function createRandomCharacter(random: () => number, id: string): Record<string, unknown> {
  const character: Record<string, unknown> = { id };
  const fields = [
    'name',
    'race',
    'strength',
    'level',
    'classes',
    'subclass',
    'xp',
    'size',
    'ac',
    'hp',
    'hitDice',
    'saveProf',
    'skillProf',
    'knownSpells',
    'spellSlotsUsed',
    'statuses',
    'featureChoices',
    'feats',
    'icon',
    'armorTraining',
    'inspiration',
    'backstory',
    'unknownField',
  ];
  fields.forEach(field => {
    if (random() < 0.5) character[field] = pick(random, ODD_VALUES);
  });
  if (random() < 0.5) character.classLevels = createRandomClassLevels(random);
  if (random() < 0.5)
    character.abilities = maybe(random, () => ({
      str: pick(random, ODD_VALUES),
      dex: pick(random, ODD_VALUES),
      cha: pick(random, ODD_VALUES),
    }));
  if (random() < 0.3) character.icon = { emoji: pick(random, ODD_VALUES), color: pick(random, ODD_VALUES) };
  if (random() < 0.3) character.hp = { current: pick(random, ODD_VALUES), max: 12 };
  return character;
}

// A slot's instances: sometimes malformed, using a few built-in, legacy and unknown template ids.
export function createRandomInstances(random: () => number): unknown {
  return maybe(random, () =>
    Object.fromEntries(
      Array.from({ length: Math.floor(random() * 4) }, (_, i) => [
        `inst_${i + 1}`,
        maybe(random, () => ({
          id: `inst_${i + 1}`,
          templateId: pick(random, ['7', '27v1', 'rope', '94', 'constructor-free', '']),
          rotation: 0,
          row: null,
          col: null,
          stackCount: 1,
        })),
      ]),
    ),
  );
}

function createRandomCampaigns(random: () => number): unknown {
  return maybe(random, () =>
    Object.fromEntries(
      Array.from({ length: Math.floor(random() * 3) }, () => [
        pick(random, ['abcd', 'WXYZ', '', 'Qq12']),
        maybe(random, () => ({
          name: pick(random, ODD_VALUES),
          role: pick(random, ODD_VALUES),
          memberCount: pick(random, ODD_VALUES),
          lastPlayed: pick(random, ODD_VALUES),
          characterId: pick(random, ODD_VALUES),
          sharedHomebrew: pick(random, ODD_VALUES),
          settings: maybe(random, () => ({
            longRest: maybe(random, () => ({
              suppliesRequired: pick(random, ODD_VALUES),
              suppliesPerCharacter: pick(random, ODD_VALUES),
              hpRestore: pick(random, ODD_VALUES),
              hpPercent: pick(random, ODD_VALUES),
            })),
            shortRest: maybe(random, () => ({
              perLongRest: pick(random, ODD_VALUES),
              healing: pick(random, ['none', 'percent', 'x']),
            })),
            homebrew: maybe(random, () => ({
              allowPlayerHomebrew: pick(random, ODD_VALUES),
              kinds: maybe(random, () => ({ spell: false, class: pick(random, ODD_VALUES) })),
            })),
            creation: maybe(random, () => ({ abilityMethod: pick(random, ODD_VALUES) })),
            progression: maybe(random, () => ({ mode: pick(random, ODD_VALUES) })),
          })),
        })),
      ]),
    ),
  );
}

function createRandomHomebrew(random: () => number): unknown {
  const folderIds = ['f1', 'f2', 'f3'];
  return maybe(random, () => ({
    entries: maybe(random, () =>
      Object.fromEntries(
        Array.from({ length: 3 }, (_, i) => [
          `e${i}`,
          maybe(random, () => ({
            id: maybe(random, () => `e${i}`),
            kind: pick(random, ['spell', 'class', 'nope', 'item']),
            name: pick(random, ODD_VALUES),
          })),
        ]),
      ),
    ),
    folders: maybe(random, () =>
      Object.fromEntries(
        folderIds.map(id => [
          id,
          maybe(random, () => ({
            id,
            name: pick(random, ODD_VALUES),
            parentId: pick(random, [...folderIds, 'gone', null, undefined]),
          })),
        ]),
      ),
    ),
    placement: maybe(random, () => ({
      e0: pick(random, [...folderIds, 'gone']),
      e1: pick(random, folderIds),
      'item:x': 'f2',
    })),
    enabled: maybe(random, () => ({
      e0: maybe(random, () => ({ characters: maybe(random, () => ['c1', 2]), campaigns: pick(random, ODD_VALUES) })),
      e1: {},
    })),
  }));
}

// A payload of a random save version with random, often malformed, contents.
export function createRandomPayload(random: () => number): unknown {
  if (random() < 0.1) return pick(random, ODD_VALUES);
  if (random() < 0.25) {
    // v1: one character at the top level. Its id is set so the root doesn't mint a random one.
    return {
      character: maybe(random, () => createRandomCharacter(random, 'c_v1')),
      instances: createRandomInstances(random),
      equipped: pick(random, ODD_VALUES),
    };
  }
  const ids = ['c_a', 'c_b', 'c_c'].slice(0, Math.floor(random() * 4));
  return {
    version: pick(random, [2, 3, 4]),
    activeCharacterId: pick(random, [...ids, 'c_gone', null]),
    characters: maybe(random, () =>
      Object.fromEntries(
        ids.map(id => [
          id,
          maybe(random, () => ({
            character: maybe(random, () => createRandomCharacter(random, id)),
            instances: createRandomInstances(random),
            db: pick(random, ODD_VALUES),
            equipLayout: pick(random, ODD_VALUES),
          })),
        ]),
      ),
    ),
    campaigns: createRandomCampaigns(random),
    homebrew: createRandomHomebrew(random),
  };
}
