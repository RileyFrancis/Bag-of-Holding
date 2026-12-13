// ─── random-characters.ts ───
// Test-only: seeded random characters on the real data files, with random
// homebrew whose tags exercise every effect kind, and random picks for whatever
// the character reaches. Shared by the rules and sheet parity tests.
import { normalizeCharacterMeta, type CharacterMeta } from '../character.ts';
import { ABILITIES, SKILLS } from '../constants.ts';
import { getCharacterEffects, getCharacterFeatRows } from '../effects.ts';
import { getFeatureChoice } from '../feature-choices.ts';
import { getOwnedClassFeatureRows, getOwnedSpeciesTraitRows, type FeatureRow } from '../features.ts';
import { buildDefaultGameData, type GameData } from '../game-data.ts';
import type { UnknownRecord } from '../untyped.ts';

import { pick, pickInt, type Random } from './random.ts';
import { readSharedDataFile } from './root-app.ts';

// ─── THE RANDOM HOMEBREW ───

// Raw entries as the homebrew editor saves them. Each case enables a random subset.

export const HOMEBREW_POOL: UnknownRecord[] = [
  {
    kind: 'class',
    id: 'hb_runecarver',
    name: 'Runecarver',
    hitDie: 'd8',
    savingThrows: ['con', 'int'],
    features: [
      {
        id: 'hb_rc_1',
        name: 'Rune Sense',
        level: 1,
        description:
          'You gain /stat{op: add, stat: con, value: 1, max: 20} and /prof{what: @save:con, level: proficient}.',
      },
      {
        id: 'hb_rc_speed',
        name: 'Rune Step',
        level: 1,
        description:
          '/stat{op: add, stat: speed, value: 10} /stat{op: add, stat: initiative, value: 2} /stat{op: subtract, stat: passive-perception, value: 1} /stat{op: add, stat: hp-max, value: 5}',
      },
      {
        id: 'hb_rc_2',
        name: 'Rune Lore',
        level: 2,
        description:
          '/choice{count: 2, options: [@skill:arcana, @skill:history, @skill:religion, /prof{what: @skill:nature, level: expertise}]}',
      },
      {
        id: 'hb_rc_3',
        name: 'Rune Gift',
        level: 3,
        description:
          '/grant{what: @feat:alert} and /grant{what: @feature:barbarian-rage} and /grant{what: @spell:mending, prepared: always}',
      },
      { id: 'hb_rc_4', name: 'Ability Score Improvement', level: 4, description: 'Raise your scores.' },
      {
        id: 'hb_rc_5',
        name: 'Rune Path',
        level: 5,
        // One option is not a choice; a list of blocks runs its bullets together.
        description: [
          'Choose one of the following options.',
          '**Only.** The one path.',
          '- first',
          '- second',
          'After.',
        ],
      },
      {
        id: 'hb_rc_6',
        name: 'Rune Mastery',
        level: 6,
        description:
          '/choice{count: 1, options: [/choice{count: 1, options: [@feat:tough, @feat:hb_grit]}, /stat{op: set, stat: str, value: 19}, @armor:heavy]}',
      },
    ],
  },
  {
    kind: 'subclass',
    id: 'hb_spellblade',
    name: 'Spellblade',
    className: 'Fighter',
    spellcasting: 'third',
    features: [
      {
        id: 'hb_sb_3',
        name: 'Spell Edge',
        level: 3,
        description: 'You gain one of the following options.\n\n**Fire.** Hot.\n\n**Ice.** Cold.',
      },
    ],
  },
  {
    kind: 'subclass',
    id: 'hb_glyphwright',
    name: 'Glyphwright',
    className: 'runecarver',
    spellcasting: 'third',
    features: [{ id: 'hb_gw_3', name: 'Glyph Lore', level: 3, description: '/stat{op: add, stat: int, value: 2}' }],
  },
  {
    kind: 'species',
    id: 'hb_stoneborn',
    name: 'Stoneborn',
    size: 'Medium',
    speed: 25,
    traits: [
      {
        id: 'hb_st_1',
        name: 'Stone Skin',
        description: '/stat{op: add, stat: ac, value: 1} /prof{what: @armor:medium, level: proficient}',
      },
      { id: 'hb_st_2', name: 'Stone Gift', level: 3, description: 'You gain an Origin feat of your choice.' },
      { id: 'hb_st_3', name: 'Stone Tongue', options: ['Dwarvish', 'Giant'], description: 'Pick one.' },
    ],
  },
  {
    kind: 'feat',
    id: 'hb_grit',
    name: 'Grit',
    category: 'general',
    requires: { level: 4, abilities: ['str', 'con'], abilityMin: 13 },
    abilityIncrease: { abilities: ['str', 'con'], max: 20 },
    description: '/stat{op: add, stat: hp-max, value: 2} /grant{what: @feat:hb_grit}',
  },
  {
    kind: 'feat',
    id: 'hb_style',
    name: 'Hb Style',
    category: 'fighting-style',
    requires: { fightingStyle: true, armor: 'medium', spellcasting: true },
    description: '/prof{what: @weapon:martial, level: proficient}',
  },
  {
    kind: 'background',
    id: 'hb_sailor',
    name: 'Sailor',
    description: '/grant{what: @item:rope} /choice{count: 1, options: [@tool:navigators-tools, @language:giant]}',
  },
  { kind: 'spell', id: 'hb_zap', name: 'Zap', level: 1, description: 'Zap.' },
  { kind: 'spell', id: 'hb_bolt', name: 'Bolt', level: 3, classes: ['Runecarver', 'Wizard'], description: 'Bolt.' },
];

// A random subset of the pool, each class with a random spellcasting type.
export function createRandomHomebrew(random: Random): UnknownRecord[] {
  return HOMEBREW_POOL.filter(() => random() < 0.6).map(entry =>
    entry.kind === 'class'
      ? { ...entry, spellcasting: pick(random, ['none', 'full', 'half', 'pact', 'bogus']) }
      : entry,
  );
}

// ─── THE RANDOM CHARACTER ───

// The registries from the shipped data files, with no homebrew.
export const DEFAULT_DATA = buildDefaultGameData({
  classes: JSON.parse(readSharedDataFile('classes.json')),
  species: JSON.parse(readSharedDataFile('species.json')),
  feats: JSON.parse(readSharedDataFile('feats.json')),
  spells: JSON.parse(readSharedDataFile('spells.json')),
  spellSlots: JSON.parse(readSharedDataFile('spell-slots.json')),
  statuses: JSON.parse(readSharedDataFile('statuses.json')),
});

const EXTRA_CLASS_NAMES = ['Runecarver', 'Mystic', ' WIZARD ', 'warlock', ''];
const EXTRA_SPECIES_NAMES = ['Stoneborn', 'Kobold', ' elf ', ''];
const BACKGROUNDS = ['Sailor', ' sailor ', 'hb_sailor', 'Acolyte', ''];

function createRandomClassLevels(random: Random, data: GameData): UnknownRecord[] {
  const names = [...data.classes.map(c => c.name), ...EXTRA_CLASS_NAMES];
  return Array.from({ length: pickInt(random, 0, 3) }, () => {
    const name = pick(random, names);
    const def = data.classes.find(c => c.name.toLowerCase() === name.trim().toLowerCase());
    const subclassNames = def ? def.subclasses.flatMap(s => [s.name, s.id]) : [];
    return {
      name,
      level: pick(random, [1, 2, 3, 4, 5, 6, 8, 11, 17, 20, pickInt(random, 1, 20)]),
      subclass: random() < 0.6 && subclassNames.length ? pick(random, subclassNames) : pick(random, ['', 'Nonsense']),
    };
  });
}

function createRandomAbilityScore(random: Random): number {
  return random() < 0.85 ? pickInt(random, 6, 20) : pickInt(random, 0, 30);
}

// A random pick for one feature card's choice, right or wrong.
function createRandomFeaturePick(random: Random, row: FeatureRow, data: GameData): unknown {
  const choice = getFeatureChoice(row);
  const abilityIds = ABILITIES.map(a => a.id);
  const featIds = data.feats.map(f => f.id);
  if (!choice || random() < 0.25) return pick(random, [undefined, 'Wrong', { feat: 'no-such-feat' }, null]);
  switch (choice.kind) {
    case 'options':
      return pick(random, choice.options);
    case 'asi':
      return pick(random, [
        { abilities: [pick(random, abilityIds), pick(random, abilityIds)] },
        { feat: true },
        { feat: pick(random, featIds) },
      ]);
    case 'feat':
      return { feat: pick(random, featIds) };
    case 'increase':
      return pick(random, [{ abilities: [pick(random, choice.abilities)] }, { abilities: [] }]);
  }
}

// A random pick for one tag choice: a right fingerprint most of the time.
function createRandomTagPick(random: Random, choice: { count: number; optionCount: number; fp: string }): unknown {
  const picks = Array.from({ length: pickInt(random, 0, choice.count + 1) }, () =>
    random() < 0.9 ? pickInt(random, 0, choice.optionCount - 1) : pick(random, [-1, 99, 'x', 1.5]),
  );
  return { picks, fp: random() < 0.85 ? choice.fp : 'stale' };
}

// Picks for whatever the character reaches, in rounds, since a pick can bring
// a feat or a nested choice that asks for its own.
function addRandomPicks(random: Random, character: CharacterMeta, data: GameData): void {
  for (let round = 0; round < 3; round++) {
    const choices = { ...character.featureChoices };
    const cardRows: [string, FeatureRow[]][] = [
      ['species', getOwnedSpeciesTraitRows(character, data)],
      ['class', getOwnedClassFeatureRows(character, data)],
      ['feat', getCharacterFeatRows(character, data)],
    ];
    cardRows.forEach(([scope, rows]) =>
      rows.forEach(row => {
        const key = `${scope}:${row.id}`;
        if (!(key in choices) && random() < 0.8) choices[key] = createRandomFeaturePick(random, row, data);
      }),
    );
    Object.values(getCharacterEffects(character, data).choices).forEach(choice => {
      if (!(choice.key in choices) && random() < 0.8) choices[choice.key] = createRandomTagPick(random, choice);
    });
    character.featureChoices = JSON.parse(JSON.stringify(choices));
  }
}

// A random normalized character, with random picks for what it reaches.
export function createRandomCharacter(random: Random, data: GameData): CharacterMeta {
  const featIds = data.feats.map(f => f.id);
  const spellIds = [...data.spells.map(s => s.id), 'hb_zap', 'no-such-spell'];
  const raw = {
    name: 'Fuzz',
    race: pick(random, [...data.species.map(s => s.name), ...EXTRA_SPECIES_NAMES]),
    background: pick(random, BACKGROUNDS),
    level: pickInt(random, 1, 20),
    classLevels: createRandomClassLevels(random, data),
    abilities: Object.fromEntries(ABILITIES.map(a => [a.id, createRandomAbilityScore(random)])),
    skillProf: Object.fromEntries(SKILLS.filter(() => random() < 0.3).map(s => [s.id, pickInt(random, 0, 2)])),
    saveProf: Object.fromEntries(ABILITIES.filter(() => random() < 0.3).map(a => [a.id, true])),
    armorTraining: { light: random() < 0.5, medium: random() < 0.3, heavy: random() < 0.2, shields: random() < 0.3 },
    hp: { current: 0, max: pickInt(random, 0, 120), temp: 0 },
    xp: pickInt(random, 0, 400000),
    feats: Array.from({ length: pickInt(random, 0, 2) }, (_, i) => ({ key: `h${i}`, id: pick(random, featIds) })),
    knownSpells: Array.from({ length: pickInt(random, 0, 8) }, () => pick(random, spellIds)),
    spellSlotsUsed: { slots: [pickInt(random, 0, 3), 1], pact: [pickInt(random, 0, 2)] },
  };
  const character = normalizeCharacterMeta(raw, 'c_fuzz');
  addRandomPicks(random, character, data);
  return character;
}
