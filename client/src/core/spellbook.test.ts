// ─── spellbook.test.ts ───
// The Spells view's rules against the root spells.js, on the real data files and
// seeded random characters with random homebrew: class rows, the Available pool,
// facet tags and options, filters, grouping, granted spells, and the stored
// preferences. Then unit tests for single facets.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import type { CharacterMeta } from './character.ts';
import { addHomebrewToGameData, type GameData, type SpellDef } from './game-data.ts';
import { DICE_FACES } from './rest.ts';
import {
  areSpellbookFiltersDefault,
  clearSpellbookClasses,
  createDefaultSpellbookPrefs,
  doesSpellPassFacet,
  doesSpellPassFilters,
  getAvailableSpells,
  getFacetOptions,
  getGrantedSpells,
  getShownSpellbookClassNames,
  getSpellbookClassRows,
  getSpellbookSections,
  getSpellGrantingClasses,
  normalizeSpellbookPrefs,
  setFacetChecked,
  setSpellbookClassChecked,
  SPELLBOOK_FACETS,
  SPELLBOOK_SORT_MODES,
  type SpellbookClassRow,
  type SpellbookPrefs,
} from './spellbook.ts';
import { createRandomCharacter, createRandomHomebrew, DEFAULT_DATA } from './test-support/random-characters.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';
import type { UnknownRecord } from './untyped.ts';

const CASES = 300;

const ROOT_SCRIPTS = [
  'constants.js',
  'helpers.js',
  'characters.js',
  'markdown.js',
  'tags.js',
  'class-features.js',
  'species-traits.js',
  'feats.js',
  'spells.js',
  'homebrew-share.js',
  'effects.js',
  'feature-choices.js',
];

type RootFunction = (...args: unknown[]) => unknown;
type RootRow = { name: string; own: boolean; entry: { maxSpellLevel: number } | null };

// ─── THE ROOT SANDBOX ───

const homebrewForCase: { list: UnknownRecord[]; key: string } = { list: [], key: '' };
const storedPrefs: { raw: string | null } = { raw: null };
const rootState = {
  character: null as unknown,
  db: {},
  instances: {},
  equipped: {},
  homebrew: { enabled: {}, entries: {}, folders: {} },
  party: { active: false },
  campaigns: {},
  activeCharacterId: null,
};
const context = loadRootScripts(ROOT_SCRIPTS, {
  state: rootState,
  DICE_FACES,
  localStorage: { getItem: () => storedPrefs.raw, setItem: () => {} },
});
Object.assign(context, {
  getUsableHomebrewOfKind: (kind: string) => homebrewForCase.list.filter(e => e.kind === kind),
  getHomebrewUsableKey: () => homebrewForCase.key,
  isReadOnly: () => false,
  isLiveStateOwnCharacter: () => true,
  _renderSpellSheetContent: () => {},
});
const root = (name: string) => evaluateInRootScope<RootFunction>(context, name);
const setRootPrefs = (prefs: SpellbookPrefs) => {
  Object.assign(context, { __prefs: JSON.parse(JSON.stringify(prefs)) });
  evaluateInRootScope(context, '(spellbookPrefs = __prefs)');
};
const getRootPrefs = () => evaluateInRootScope<SpellbookPrefs>(context, 'spellbookPrefs');

function assertSame(label: string, ours: unknown, theirs: unknown): void {
  const a = toPlainData(ours ?? null);
  const b = toPlainData(theirs ?? null);
  if (isDeepStrictEqual(a, b)) return;
  assert.fail(`${label}\n  ours:   ${JSON.stringify(a)?.slice(0, 400)}\n  theirs: ${JSON.stringify(b)?.slice(0, 400)}`);
}

// ─── RANDOM CASES ───

type Case = { random: Random; data: GameData; character: CharacterMeta; rootRows: RootRow[] };

function createCase(seed: number): Case {
  const random = createRandom(seed);
  const homebrew = createRandomHomebrew(random);
  const data = addHomebrewToGameData(DEFAULT_DATA, homebrew);
  homebrewForCase.list = JSON.parse(JSON.stringify(homebrew));
  homebrewForCase.key = `case-${seed}`;
  const character = createRandomCharacter(random, data);
  rootState.character = JSON.parse(JSON.stringify(character));
  const rootRows = root('_getSpellbookClassRows')(root('_getSpellcastingEntries')(rootState.character)) as RootRow[];
  return { random, data, character, rootRows };
}

// A few class boxes and facet chips toggled, and a random sort.
function createRandomPrefs(random: Random, rows: SpellbookClassRow[], available: SpellDef[]): SpellbookPrefs {
  let prefs = createDefaultSpellbookPrefs(pick(random, SPELLBOOK_SORT_MODES));
  for (let i = pickInt(random, 0, 3); i > 0 && rows.length; i--) {
    prefs = setSpellbookClassChecked(prefs, pick(random, rows), random() < 0.5);
  }
  SPELLBOOK_FACETS.forEach(facet => {
    if (random() < 0.6 || !available.length) return;
    const tags = facet.getTags(pick(random, available));
    if (tags.length) prefs = setFacetChecked(prefs, facet.key, pick(random, tags), true);
    if (random() < 0.2) prefs = setFacetChecked(prefs, facet.key, 'Not a real tag', true);
  });
  return prefs;
}

const toRootRow = (row: SpellbookClassRow, rootRows: RootRow[]) => rootRows.find(r => r.name === row.name)!;
const ids = (spells: SpellDef[]) => spells.map(s => s.id);

// ─── PARITY ───

describe('spellbook parity with the root app', () => {
  it('builds the same class rows, pool, facets, filters and groups', () => {
    let filteredCases = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const { random, data, character, rootRows } = createCase(seed);
      const label = `seed ${seed}`;
      const rows = getSpellbookClassRows(character, data);
      assertSame(
        `${label}: class rows`,
        rows,
        rootRows.map(r => ({ name: r.name, isOwn: r.own, maxSpellLevel: r.own ? r.entry!.maxSpellLevel : 0 })),
      );

      const available = getAvailableSpells(data, rows);
      const rootAvailable = root('_getSpellbookAvailableSpells')(rootRows) as SpellDef[];
      assertSame(`${label}: available`, ids(available), ids(rootAvailable));

      const prefs = createRandomPrefs(random, rows, available);
      setRootPrefs(prefs);
      if (!areSpellbookFiltersDefault(prefs)) filteredCases++;
      assertSame(
        `${label}: filters default`,
        areSpellbookFiltersDefault(prefs),
        root('_areSpellbookFiltersDefault')(prefs),
      );
      assertSame(
        `${label}: shown classes`,
        [...getShownSpellbookClassNames(prefs, rows)],
        [...(root('_getShownSpellbookClassNames')(rootRows) as Set<string>)],
      );

      const rootFacets = evaluateInRootScope<{ tags: (s: SpellDef) => string[] }[]>(context, 'SPELLBOOK_FACETS');
      SPELLBOOK_FACETS.forEach((facet, i) => {
        assertSame(
          `${label}: ${facet.key} options`,
          getFacetOptions(facet, available, prefs[facet.key]),
          root('_getSpellbookFacetOptions')(rootFacets[i], rootAvailable, prefs[facet.key]),
        );
      });
      available.forEach((spell, i) => {
        const at = `${label}: ${spell.id}`;
        SPELLBOOK_FACETS.forEach((facet, f) =>
          assertSame(`${at} ${facet.key}`, facet.getTags(spell), rootFacets[f].tags(rootAvailable[i])),
        );
        assertSame(
          `${at} classes`,
          getSpellGrantingClasses(spell, rows),
          root('_getSpellGrantingClasses')(rootAvailable[i], rootRows),
        );
        assertSame(
          `${at} filters`,
          doesSpellPassFilters(spell, rows, prefs),
          root('_doesSpellPassFilters')(rootAvailable[i], rootRows, prefs),
        );
      });

      const sections = getSpellbookSections(available, rows, prefs);
      const rootSections = root('_getSpellbookSections')(rootAvailable, rootRows, prefs) as {
        heading: string | null;
        spells: SpellDef[];
      }[];
      assertSame(
        `${label}: sections`,
        sections.map(s => [s.heading, ids(s.spells)]),
        rootSections.map(s => [s.heading, ids(s.spells)]),
      );

      const granted = getGrantedSpells(character, data);
      const rootGranted = root('_getGrantedSpells')(rootState.character) as { spell: SpellDef; label: string }[];
      assertSame(
        `${label}: granted`,
        granted.map(g => [g.spell.id, g.label]),
        rootGranted.map(g => [g.spell.id, g.label]),
      );
    }
    assert.ok(filteredCases > CASES / 4, `only ${filteredCases} cases had a filter on`);
  });

  it('edits class boxes and facet chips the same way', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const { random, data, character, rootRows } = createCase(seed + 5000);
      const rows = getSpellbookClassRows(character, data);
      if (!rows.length) continue;
      let prefs = createRandomPrefs(random, rows, getAvailableSpells(data, rows));
      setRootPrefs(prefs);
      for (let step = 0; step < 6; step++) {
        const roll = random();
        if (roll < 0.6) {
          const row = pick(random, rows);
          const isChecked = random() < 0.5;
          prefs = setSpellbookClassChecked(prefs, row, isChecked);
          root('_setSpellbookClassChecked')(toRootRow(row, rootRows), isChecked);
        } else if (roll < 0.8) {
          prefs = clearSpellbookClasses(prefs, rows);
          root('_clearSpellbookClasses')(rootRows);
        } else {
          const facet = pick(random, SPELLBOOK_FACETS);
          const tag = pick(random, ['V', 'S', 'M', 'Action', 'Self', 'Evocation']);
          const isChecked = random() < 0.6;
          prefs = setFacetChecked(prefs, facet.key, tag, isChecked);
          root('_setSpellbookFilter')(facet.key, tag, isChecked);
        }
        // The same members; the root edits its lists in place, so order can differ after a re-check.
        const sorted = (p: SpellbookPrefs) =>
          Object.fromEntries(Object.entries(p).map(([k, v]) => [k, Array.isArray(v) ? [...v].sort() : v]));
        assertSame(`seed ${seed} step ${step}`, sorted(prefs), sorted(getRootPrefs()));
      }
    }
  });

  it('reads stored preferences the same way', () => {
    const samples: unknown[] = [
      null,
      'not json',
      { sortMode: 'school', schools: ['Evocation', 3, null], hiddenClasses: 'Wizard' },
      { sortMode: 'bogus', shownExtraClasses: ['Bard'], durations: ['Concentration'], extra: 1 },
      [1, 2, 3],
    ];
    samples.forEach((sample, i) => {
      storedPrefs.raw = typeof sample === 'string' ? sample : JSON.stringify(sample);
      const theirs = root('_loadSpellbookPrefs')();
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(storedPrefs.raw ?? 'null');
      } catch {
        parsed = null;
      }
      assertSame(`sample ${i}`, normalizeSpellbookPrefs(parsed), theirs);
    });
  });
});

// ─── FACETS ───

describe('spellbook facets', () => {
  const spell = (fields: Partial<SpellDef>): SpellDef => ({
    id: 'x',
    name: 'X',
    level: 1,
    school: 'Evocation',
    castingTime: '',
    range: '',
    components: '',
    duration: '',
    classes: [],
    source: '',
    description: '',
    ...fields,
  });
  const facet = (key: string) => SPELLBOOK_FACETS.find(f => f.key === key)!;

  it('reads casting time, ritual, components, range and concentration', () => {
    assert.deepEqual(
      facet('castingTimes').getTags(spell({ castingTime: 'bonus action, which you take after a hit' })),
      ['Bonus Action'],
    );
    assert.deepEqual(facet('castingTimes').getTags(spell({ castingTime: '10 Minutes (ritual)' })), [
      '10 minutes',
      'Ritual',
    ]);
    assert.deepEqual(facet('components').getTags(spell({ components: 'V, S, M (a pinch of salt)' })), ['V', 'S', 'M']);
    assert.deepEqual(facet('ranges').getTags(spell({ range: '60 Feet' })), ['60 feet']);
    assert.deepEqual(facet('durations').getTags(spell({ duration: 'Concentration, up to 1 minute' })), [
      '1 minute',
      'Concentration',
    ]);
  });

  it('needs every checked component, but any checked school', () => {
    const fire = spell({ components: 'V, S', school: 'Evocation' });
    assert.equal(doesSpellPassFacet(fire, facet('components'), ['V', 'M']), false);
    assert.equal(doesSpellPassFacet(fire, facet('components'), ['V', 'S']), true);
    assert.equal(doesSpellPassFacet(fire, facet('schools'), ['Evocation', 'Illusion']), true);
    assert.equal(doesSpellPassFacet(fire, facet('schools'), []), true);
  });
});
