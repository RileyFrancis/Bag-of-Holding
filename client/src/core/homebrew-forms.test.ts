// ─── homebrew-forms.test.ts ───
// The homebrew editor's forms, saving and preview against the root
// homebrew-editor.js and homebrew-preview.js: the same fields, the same saved entry
// from the same values, and the same facts, Try it lines, picks and tag problems.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import type { HomebrewKind } from './constants.ts';
import { collectTagEffects } from './effects.ts';
import { getFeatureCardKey } from './features.ts';
import {
  createHomebrewPart,
  createHomebrewValues,
  getHomebrewClassNames,
  getHomebrewFields,
  getHomebrewSaveResult,
  type HomebrewField,
  type HomebrewValues,
} from './homebrew-forms.ts';
import { applyPreviewPick, getHomebrewPreview, getHomebrewTagProblems, getTryItLines } from './homebrew-preview.ts';
import { createBlankHomebrew, type HomebrewEntry } from './homebrew.ts';
import { createRefIndex } from './refs.ts';
import { DEFAULT_DATA } from './test-support/random-characters.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';
import type { UnknownRecord } from './untyped.ts';

const CASES = 400;
const KINDS: HomebrewKind[] = ['class', 'subclass', 'species', 'background', 'feat', 'item', 'spell'];

const rootState = {
  character: null,
  db: {},
  instances: {},
  equipped: {},
  characters: {},
  homebrew: createBlankHomebrew(),
  party: { active: false },
  campaigns: {},
  activeCharacterId: null,
};
const root = loadRootScripts(
  [
    'constants.js',
    'items.js',
    'helpers.js',
    'characters.js',
    'homebrew.js',
    'homebrew-editor.js',
    'homebrew-preview.js',
    'homebrew-share.js',
    'character-sheet.js',
    'tags.js',
    'tag-chips.js',
    'markdown.js',
    'class-features.js',
    'species-traits.js',
    'feature-choices.js',
    'feats.js',
    'effects.js',
    'tag-choices.js',
    'spells.js',
    'statuses.js',
  ],
  { state: rootState },
);

function runRoot<T>(expression: string, ...args: unknown[]): T {
  root.__args = args;
  return evaluateInRootScope<T>(root, expression);
}

// No homebrew is enabled here, and saving hands the entry back instead of storing it.
runRoot(`(() => {
  getUsableHomebrewOfKind = () => [];
  getHomebrewUsableKey = () => '';
  renderHomebrewPreview = () => {};
  addHomebrewEntry = (kind, data) => { __saved = data; };
  updateHomebrewEntry = (id, data) => { __saved = data; };
})()`);
root.alert = (message: string) => {
  root.__error = message;
};
root.hideModal = () => {};

const CLASS_NAMES = getHomebrewClassNames(DEFAULT_DATA, createBlankHomebrew());
const REFS = createRefIndex({ data: DEFAULT_DATA, templates: {} });

// ─── RANDOM FORMS ───

const TAG_TEXTS = [
  '',
  'Plain words.',
  'You gain /stat{op: add, stat: str, value: 1, max: 20}.',
  '/stat{op: add, stat: speed, value: 10} /stat{op: add, stat: ac, value: 1} /stat{op: subtract, stat: hp-max, value: 3}',
  '/choice{count: 1, options: [@skill:arcana, /choice{count: 2, options: [@skill:history, @skill:nature, @skill:religion]}]}',
  '/grant{what: @item:rope, count: 2} /grant{what: @spell:mending, prepared: always}',
  '/prof{what: @skill:stealth, level: expertise} /stat{op: set, stat: passive-perception, value: 15}',
  '/stat{op: add} and /grant{what: @spell:nope} and /stat{broken',
  '/choice{count: 3, options: [@feat:alert]} @feat:gone',
];

function createRandomParts(random: Random): UnknownRecord[] {
  return Array.from({ length: pickInt(random, 0, 5) }, (_, i) => ({
    id: `part_${i}`,
    name: pick(random, ['Rage', ' Trimmed ', '', 'Zeal', 'Ability Score Improvement']),
    level: pickInt(random, 1, 20),
    description: pick(random, TAG_TEXTS),
    unlocks: random() < 0.2 ? ['subclass'] : [],
  }));
}

function createRandomValue(random: Random, field: HomebrewField): unknown {
  switch (field.type) {
    case 'text':
      return pick(random, ['', 'Something', ' padded ', 'a, B ,, c']);
    case 'number':
      return pick(random, ['', 0, 1, 2, 13, 20]);
    case 'textarea':
      return pick(random, TAG_TEXTS);
    case 'select':
      return pick(random, field.options).value;
    case 'toggle':
      return random() < 0.5;
    case 'checks':
      return field.options
        .map(option => option.value)
        .filter(() => random() < 0.3)
        .sort(() => random() - 0.5);
    case 'cost':
      return { cp: 0, sp: pickInt(random, 0, 5), ep: 0, gp: pickInt(random, 0, 50), pp: 0 };
    case 'shape':
      return pick(random, [[[1]], [[1, 1]], [[1, 0], [1, 1]]]); // prettier-ignore
    default:
      return createRandomParts(random);
  }
}

function createRandomValues(random: Random, fields: HomebrewField[]): HomebrewValues {
  const values = createHomebrewValues(fields, null);
  fields.forEach(field => {
    if (random() < 0.7) values[field.key] = createRandomValue(random, field);
  });
  if (random() < 0.9) values.name = pick(random, ['Brewed', ' Padded ', 'x']);
  return values;
}

function assertSame(label: string, ours: unknown, theirs: unknown): void {
  const a = toPlainData(ours ?? null);
  const b = toPlainData(theirs ?? null);
  if (isDeepStrictEqual(a, b)) return;
  assert.fail(`${label}\n  ours:   ${JSON.stringify(a)?.slice(0, 600)}\n  theirs: ${JSON.stringify(b)?.slice(0, 600)}`);
}

// ─── FORMS AND SAVING ───

describe('homebrew form parity with the root app', () => {
  it('has the same fields, options, defaults and conditions', () => {
    KINDS.forEach(kind => {
      const fields = getHomebrewFields(kind, CLASS_NAMES);
      const theirs = runRoot<UnknownRecord[]>(
        `HB_FORMS[__args[0]]().map(f => ({
          key: f.key,
          type: f.type,
          label: f.label,
          required: !!f.required,
          half: !!f.half,
          placeholder: f.placeholder ?? '',
          max: f.max ?? null,
          options: ['select', 'checks'].includes(f.type)
            ? _getHomebrewFieldOptions(f).map(([value, label]) => [value, label.replace(/^— | —$/g, '')])
            : null,
          initial: _getHomebrewFieldDefault(f),
        }))`,
        kind,
      );
      const ours = fields.map(field => ({
        key: field.key,
        type: field.type,
        label: field.label,
        required: !!field.isRequired,
        half: !!field.isHalf,
        placeholder: 'placeholder' in field ? (field.placeholder ?? '') : '',
        max: field.type === 'checks' ? (field.max ?? null) : null,
        options: 'options' in field ? field.options.map(option => [option.value, option.label]) : null,
        initial: createHomebrewValues([field], null)[field.key],
      }));
      assert.equal(ours.length, theirs.length, kind);
      ours.forEach((field, i) => assertSame(`${kind}.${field.key}`, field, theirs[i]));
    });
  });

  it('shows the same fields for the same values', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const kind = pick(random, KINDS);
      const fields = getHomebrewFields(kind, CLASS_NAMES);
      const values = createRandomValues(random, fields);
      assertSame(
        `seed ${seed} ${kind}`,
        fields.filter(field => field.isShown?.(values) ?? true).map(field => field.key),
        runRoot(
          'HB_FORMS[__args[0]]().filter(f => !f.showIf || f.showIf(__args[1])).map(f => f.key)',
          kind,
          toPlainData(values),
        ),
      );
    }
  });

  it('saves the same entry, or gives the same reason not to', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const kind = pick(random, KINDS);
      const fields = getHomebrewFields(kind, CLASS_NAMES);
      const values = createRandomValues(random, fields);
      if (random() < 0.1) values.name = ' ';
      if (kind === 'subclass' && random() < 0.2) values.className = '';
      const before = JSON.stringify(values);
      const result = getHomebrewSaveResult(kind, fields, values);
      assert.equal(JSON.stringify(values), before, 'the form is left as it was');

      root.__saved = null;
      root.__error = null;
      runRoot(
        `(() => {
          hbEdit = { kind: __args[0], entryId: null, fields: HB_FORMS[__args[0]](), values: __args[1], dirty: true };
          _saveHomebrewForm();
        })()`,
        kind,
        toPlainData(values),
      );
      const label = `seed ${seed} ${kind}`;
      if ('error' in result) assert.equal(result.error, root.__error, label);
      else assertSame(label, result.data, root.__saved);
    }
  });

  it('reads a saved entry back into the same form', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const kind = pick(random, KINDS);
      const fields = getHomebrewFields(kind, CLASS_NAMES);
      const result = getHomebrewSaveResult(kind, fields, createRandomValues(random, fields));
      if ('error' in result) continue;
      const entry = { ...toPlainData(result.data), id: 'hb_1', kind } as HomebrewEntry;
      const theirs = runRoot(
        `(() => {
          const [kind, entry] = __args;
          const saved = (HB_FROM_ENTRY[kind] ?? (e => e))(entry);
          return Object.fromEntries(HB_FORMS[kind]().map(f => [
            f.key,
            saved[f.key] === undefined ? _getHomebrewFieldDefault(f) : saved[f.key],
          ]));
        })()`,
        kind,
        entry,
      );
      const values = createHomebrewValues(fields, entry);
      assertSame(`seed ${seed} ${kind}`, values, theirs);

      // Saving an opened entry untouched changes nothing.
      const again = getHomebrewSaveResult(kind, fields, values);
      assertSame(`seed ${seed} ${kind} again`, 'data' in again && again.data, result.data);
    }
  });

  it('makes parts the root reads', () => {
    const feature = createHomebrewPart('feature', 3);
    assert.match(feature.id, /^hbfeat_[a-z0-9]+$/);
    assert.deepEqual({ ...feature, id: '' }, { id: '', name: '', level: 3, description: '', unlocks: [] });
    assert.match(createHomebrewPart('trait', 1).id, /^hbtrait_[a-z0-9]+$/);
  });
});

// ─── THE PREVIEW ───

describe('homebrew preview parity with the root app', () => {
  it('gives the same facts, cards, Try it lines and problems', () => {
    let pickCount = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const kind = pick(random, KINDS);
      const label = `seed ${seed} ${kind}`;
      const values = createRandomValues(random, getHomebrewFields(kind, CLASS_NAMES));
      const level = pickInt(random, 1, 20);
      const preview = getHomebrewPreview(kind, values, level);

      runRoot(
        `(() => {
          hbEdit = { kind: __args[0], entryId: null, fields: [], values: __args[1], dirty: false };
          hbPreviewLevel = __args[2];
          hbPreviewChoices = {};
          __draft = getHomebrewDraft();
          __model = _getHomebrewPreviewModel(__draft);
        })()`,
        kind,
        toPlainData(values),
        level,
      );
      assertSame(`${label} entry`, preview.entry, root.__draft.entry);
      if (kind !== 'background' && kind !== 'item' && kind !== 'spell') {
        assertSame(`${label} facts`, preview.facts, runRoot('_getPreviewFacts(__draft.entry, __draft.kind)'));
      }
      assertSame(`${label} sources`, preview.sources, root.__model.sources);
      assert.equal(preview.hasLevels, root.__model.hasLevels, label);

      const theirProblems = runRoot<UnknownRecord[]>('_getHomebrewTagProblems(__draft)');
      assertSame(
        `${label} problems`,
        getHomebrewTagProblems(kind, values, REFS).map(p => [p.where, p.message, p.ordinal]),
        theirProblems.map(p => [p.where, p.message, p.ordinal]),
      );

      // A few picks, each from the choices the last left open.
      let picks: UnknownRecord = {};
      for (let step = 0; step < 4; step++) {
        const report = collectTagEffects(preview.sources, picks);
        runRoot('(() => { hbPreviewReport = collectTagEffects(__model.sources, hbPreviewChoices); })()');
        assertSame(`${label} report ${step}`, report, runRoot('hbPreviewReport'));
        assertSame(
          `${label} lines ${step}`,
          getTryItLines(preview, report, REFS),
          runRoot<UnknownRecord[]>('_getHomebrewPreviewTryLines(__draft, hbPreviewReport)').map(line => ({
            text: line.text,
            isQuiet: !!line.isQuiet,
          })),
        );
        const keys = Object.keys(report.choices);
        if (!keys.length) break;
        const key = pick(random, keys);
        const index = pickInt(random, 0, 2);
        picks = applyPreviewPick(picks, report, key, index) ?? picks;
        runRoot(
          `(() => {
            const option = { dataset: { index: String(__args[1]) }, disabled: false };
            option.closest = () => ({ dataset: { choiceKey: __args[0] } });
            _onHomebrewPreviewChoiceClick({ target: { closest: () => option } });
          })()`,
          key,
          index,
        );
        assertSame(`${label} picks ${step}`, picks, runRoot('hbPreviewChoices'));
        pickCount += Object.keys(picks).length;
      }
    }
    assert.ok(pickCount > CASES / 8, `only ${pickCount} picks compared`);
  });

  it('keys each card as its effect source is keyed', () => {
    const fields = getHomebrewFields('species', CLASS_NAMES);
    const values = createHomebrewValues(fields, null);
    values.traits = [{ ...createHomebrewPart('trait', 5), name: 'Late' }];
    const preview = getHomebrewPreview('species', values, 5);
    assert.equal(preview.sources[0].cardKey, getFeatureCardKey(preview.rows[0], 'preview'));
    assert.equal(getHomebrewPreview('species', values, 4).sources.length, 0, 'a locked card does nothing');
  });
});
