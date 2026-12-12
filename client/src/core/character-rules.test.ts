// ─── character-rules.test.ts ───
// The character rules against the root app, on the real data files: seeded
// random characters with random homebrew (whose tags exercise every effect kind),
// each checked for effects, ability scores, skills and saves, spell slots and
// Pact Magic, feature rows, pending picks, feat prerequisites, unlocks and refs.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { getClassEntries, normalizeCharacterMeta, type CharacterMeta } from './character.ts';
import { ABILITIES, SKILLS } from './constants.ts';
import {
  getCharacterEffects,
  getCharacterFeatRows,
  getEffectiveAbilityScore,
  getEffectiveHpMax,
  getEffectProficiencies,
  getGrantedSpellEntries,
  getTagChoiceFingerprint,
  hasArmorTraining,
} from './effects.ts';
import {
  getFeatPrerequisiteProblem,
  getFeatureChoice,
  getPendingChoices,
  getPendingFeatureChoiceKeys,
  hasFightingStyleFeature,
} from './feature-choices.ts';
import {
  getClassFeatureRows,
  getOwnedClassFeatureRows,
  getOwnedSpeciesTraitRows,
  getPickedFeatRows,
  getSpeciesTraitRows,
  getUnlockedSheetKeys,
  isSubclassChoicePending,
  type FeatureRow,
} from './features.ts';
import {
  addHomebrewToGameData,
  buildDefaultGameData,
  findClassByName,
  findSubclassByName,
  type GameData,
} from './game-data.ts';
import { createRefIndex } from './refs.ts';
import {
  getInitiativeBonus,
  getPassivePerception,
  getProficiencyBonus,
  getSaveModifier,
  getSkillModifier,
  getXpLevelSpan,
} from './sheet-rules.ts';
import {
  getCastOptions,
  getMulticlassCasterLevel,
  getMulticlassSpellSlots,
  getPactMagicSlots,
  getSpellChoiceShortfall,
  getSpellcastingEntries,
  hasSpellcastingFeature,
} from './spell-slots.ts';
import { TAG_REF_KINDS, parseTagString, type TagNode } from './tags.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';
import type { UnknownRecord } from './untyped.ts';

const CASES = 300;
const REGISTRY_CHECK_EVERY = 25; // the full registries are large; compare them on some cases

const ROOT_RULES_SCRIPTS = [
  'constants.js',
  'characters.js',
  'character-sheet.js',
  'markdown.js',
  'tags.js',
  'class-features.js',
  'species-traits.js',
  'feats.js',
  'spells.js',
  'statuses.js',
  'homebrew-share.js',
  'effects.js',
  'feature-choices.js',
  'pending-choices.js',
];

type RootFunction = (...args: unknown[]) => unknown;

// ─── THE RANDOM HOMEBREW ───
// Raw entries as the homebrew editor saves them. Each case enables a random subset.

const HOMEBREW_POOL: UnknownRecord[] = [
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

function createRandomHomebrew(random: Random): UnknownRecord[] {
  return HOMEBREW_POOL.filter(() => random() < 0.6).map(entry =>
    entry.kind === 'class'
      ? { ...entry, spellcasting: pick(random, ['none', 'full', 'half', 'pact', 'bogus']) }
      : entry,
  );
}

// ─── THE RANDOM CHARACTER ───

const DEFAULT_DATA = buildDefaultGameData({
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

function createRandomCharacter(random: Random, data: GameData): CharacterMeta {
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

// ─── COMPARING ───

// Both sides as plain data, reporting a short excerpt of each on a mismatch.
function assertSame(label: string, ours: unknown, theirs: unknown): void {
  const a = toPlainData(ours ?? null);
  const b = toPlainData(theirs ?? null);
  if (isDeepStrictEqual(a, b)) return;
  assert.fail(`${label}\n  ours:   ${JSON.stringify(a)?.slice(0, 400)}\n  theirs: ${JSON.stringify(b)?.slice(0, 400)}`);
}

describe('character rules parity with the root app', () => {
  const homebrewForCase: { list: UnknownRecord[]; key: string } = { list: [], key: '' };
  const rootState = {
    character: null as unknown,
    db: {},
    homebrew: { enabled: {}, entries: {}, folders: {} },
    party: { active: false },
    campaigns: {},
    activeCharacterId: null,
  };
  const context = loadRootScripts(ROOT_RULES_SCRIPTS, { state: rootState });
  // The homebrew-access half (who may use what) is stage 2's; here every
  // enabled entry is usable, and a fresh key per case resets the root's memos.
  Object.assign(context, {
    getUsableHomebrewOfKind: (kind: string) => homebrewForCase.list.filter(e => e.kind === kind),
    getHomebrewUsableKey: () => homebrewForCase.key,
    isReadOnly: () => false,
    isLiveStateOwnCharacter: () => true,
  });
  const root = (name: string) => evaluateInRootScope<RootFunction>(context, name);

  it('derives the same rules for random characters', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const homebrew = createRandomHomebrew(random);
      const data = addHomebrewToGameData(DEFAULT_DATA, homebrew);
      const character = createRandomCharacter(random, data);
      homebrewForCase.list = JSON.parse(JSON.stringify(homebrew));
      homebrewForCase.key = `case-${seed}`;
      rootState.character = JSON.parse(JSON.stringify(character));
      const c = rootState.character;
      const at = (what: string) => `${what}, seed ${seed}`;

      if (seed % REGISTRY_CHECK_EVERY === 1) {
        assertSame(at('classes'), data.classes, root('getAllClasses')());
        assertSame(at('species'), data.species, root('getAllSpecies')());
        assertSame(at('feats'), data.feats, root('getAllFeats')());
        assertSame(
          at('spells'),
          data.spells.map(({ homebrew: _, ...s }) => s),
          root('getAllSpells')(),
        );
        const refs = createRefIndex({ data, templates: {} });
        TAG_REF_KINDS.forEach(kind =>
          assertSame(at(`${kind.id} refs`), refs.getRefEntries(kind.id), root('getRefEntries')(kind.id)),
        );
      }

      // Effects and what reads them.
      assertSame(at('effects'), getCharacterEffects(character, data), root('getCharacterEffects')(c));
      ABILITIES.forEach(a => {
        assertSame(at(`${a.id} score`), getEffectiveAbilityScore(character, data, a.id), root('getAbilityScore')(a.id));
        assertSame(at(`${a.id} save`), getSaveModifier(character, data, a.id), root('getSaveModifier')(a.id));
      });
      SKILLS.forEach(skill =>
        assertSame(at(`${skill.id} skill`), getSkillModifier(character, data, skill), root('getSkillModifier')(skill)),
      );
      assertSame(at('hp max'), getEffectiveHpMax(character, data), root('getEffectiveHpMax')(c));
      assertSame(at('proficiency bonus'), getProficiencyBonus(character), root('getProficiencyBonus')());
      assertSame(at('passive perception'), getPassivePerception(character, data), root('_getPassivePerception')());
      assertSame(at('initiative'), getInitiativeBonus(character, data), root('getInitiativeBonus')());
      assertSame(at('xp span'), getXpLevelSpan(character), root('_getXpLevelSpan')());
      ['light', 'medium', 'heavy', 'shields'].forEach(id =>
        assertSame(at(`${id} armor`), hasArmorTraining(character, data, id), root('hasArmorTraining')(c, id)),
      );
      const refs = createRefIndex({ data, templates: {} });
      ['skill', 'save', 'armor', 'weapon', 'tool', 'language'].forEach(kind =>
        assertSame(
          at(`${kind} proficiencies`),
          getEffectProficiencies(character, data, kind, refs.getRefDisplayName),
          root('getEffectProficiencies')(c, kind),
        ),
      );
      assertSame(at('granted spells'), getGrantedSpellEntries(character, data), root('getGrantedSpellEntries')(c));

      // Spell slots and Pact Magic.
      const entries = getClassEntries(character);
      const casterLevel = getMulticlassCasterLevel(data, entries);
      assertSame(at('caster level'), casterLevel, root('_getMulticlassCasterLevel')(root('getClassEntries')(c)));
      assertSame(
        at('slots'),
        getMulticlassSpellSlots(data, casterLevel),
        root('_getMulticlassSpellSlots')(casterLevel),
      );
      assertSame(at('pact slots'), getPactMagicSlots(character, data), root('_getPactMagicSlots')(c));
      assertSame(
        at('spellcasting entries'),
        getSpellcastingEntries(character, data),
        root('_getSpellcastingEntries')(c),
      );
      assertSame(at('has spellcasting'), hasSpellcastingFeature(character, data), root('hasSpellcastingFeature')(c));
      assertSame(at('spell shortfall'), getSpellChoiceShortfall(character, data), root('getSpellChoiceShortfall')(c));
      [1, 3, 5, 9].forEach(level =>
        assertSame(
          at(`cast options ${level}`),
          getCastOptions(character, data, { level }),
          root('_getCastOptions')(c, { level }),
        ),
      );

      // Feature rows, picks and unlocks.
      assertSame(at('class rows'), getClassFeatureRows(character, data), root('_getClassFeatureRows')(c));
      assertSame(at('species rows'), getSpeciesTraitRows(character, data), root('_getSpeciesTraitRows')(c));
      assertSame(at('picked feats'), getPickedFeatRows(character, data), root('getPickedFeatRows')(c));
      assertSame(at('all feats'), getCharacterFeatRows(character, data), root('getCharacterFeatRows')(c));
      assertSame(
        at('pending keys'),
        getPendingFeatureChoiceKeys(character, data),
        root('getPendingFeatureChoiceKeys')(c),
      );
      assertSame(at('pending choices'), getPendingChoices(character, data), root('getPendingChoices')(c));
      assertSame(at('fighting style'), hasFightingStyleFeature(character, data), root('hasFightingStyleFeature')(c));
      entries.forEach((entry, i) =>
        assertSame(
          at(`subclass pending ${i}`),
          isSubclassChoicePending(entry, data),
          root('isSubclassChoicePending')(entry),
        ),
      );
      data.feats.forEach(feat =>
        assertSame(
          at(`prerequisite ${feat.id}`),
          getFeatPrerequisiteProblem(feat, character, data),
          root('getFeatPrerequisiteProblem')(root('findFeatById')(feat.id), c),
        ),
      );
      const isAuthoritative = root('_areClassUnlocksAuthoritative')(c) && root('areSpeciesUnlocksAuthoritative')(c);
      const rootKeys = isAuthoritative
        ? [
            ...(root('_getClassUnlockedSheetKeys')(c) as Set<string>),
            ...(root('getSpeciesUnlockKeys')(c) as Set<string>),
          ]
        : null;
      const ourKeys = getUnlockedSheetKeys(character, data);
      assertSame(at('unlocks'), ourKeys && [...ourKeys].sort(), rootKeys && [...new Set(rootKeys)].sort());
    }
  });

  it('reaches the cases the rules branch on', () => {
    // Guards against a generator that stops producing the interesting inputs.
    let madeChoices = 0;
    let staleChoices = 0;
    let grantedSources = 0;
    let pactCasters = 0;
    let thirdCasters = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const data = addHomebrewToGameData(DEFAULT_DATA, createRandomHomebrew(random));
      const character = createRandomCharacter(random, data);
      const report = getCharacterEffects(character, data);
      const statuses = Object.values(report.choices).map(ch => ch.status);
      madeChoices += statuses.filter(s => s === 'made').length;
      staleChoices += statuses.filter(s => s === 'stale').length;
      grantedSources += report.grantedSources.length;
      if (getPactMagicSlots(character, data)) pactCasters++;
      const isThirdCaster = (e: { name: string; subclass: string }) =>
        findSubclassByName(findClassByName(data, e.name), e.subclass)?.spellcasting === 'third';
      if (getClassEntries(character).some(isThirdCaster)) thirdCasters++;
    }
    assert.ok(madeChoices > 20, `${madeChoices} made tag choices`);
    assert.ok(staleChoices > 5, `${staleChoices} stale tag choices`);
    assert.ok(grantedSources > 20, `${grantedSources} granted sources`);
    assert.ok(pactCasters > 10, `${pactCasters} Pact Magic casters`);
    assert.ok(thirdCasters > 5, `${thirdCasters} third casters`);
  });

  it('fingerprints a choice the same way', () => {
    const fingerprint = root('getTagChoiceFingerprint');
    HOMEBREW_POOL.flatMap(e => [
      ...((e.features ?? []) as UnknownRecord[]),
      ...((e.traits ?? []) as UnknownRecord[]),
      e,
    ])
      .map(e => String(e.description ?? ''))
      .forEach(text =>
        parseTagString(text)
          .children.filter((n): n is TagNode => n.type === 'tag' && n.name === 'choice')
          .forEach(node => assert.equal(getTagChoiceFingerprint(node), fingerprint(node), text)),
      );
  });
});
