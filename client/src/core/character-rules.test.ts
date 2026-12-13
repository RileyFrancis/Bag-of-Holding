// ─── character-rules.test.ts ───
// The character rules against the root app, on the real data files: seeded
// random characters with random homebrew (whose tags exercise every effect kind),
// each checked for effects, ability scores, skills and saves, spell slots and
// Pact Magic, feature rows, pending picks, feat prerequisites, unlocks and refs.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { getClassEntries } from './character.ts';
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
  getPendingChoices,
  getPendingFeatureChoiceKeys,
  hasFightingStyleFeature,
} from './feature-choices.ts';
import {
  getClassFeatureRows,
  getPickedFeatRows,
  getSpeciesTraitRows,
  getUnlockedSheetKeys,
  isSubclassChoicePending,
} from './features.ts';
import { addHomebrewToGameData, findClassByName, findSubclassByName } from './game-data.ts';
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
import {
  createRandomCharacter,
  createRandomHomebrew,
  DEFAULT_DATA,
  HOMEBREW_POOL,
} from './test-support/random-characters.ts';
import { createRandom } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';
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
