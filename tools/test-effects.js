// =============================================================================
// TEST-EFFECTS — checks the pure half of src/js/effects.js (run: node tools/test-effects.js)
// =============================================================================
'use strict';

// Loads constants.js, tags.js and effects.js into one vm context, the way the
// browser shares globals between classic scripts, then checks how tags and saved
// picks turn into effects: choices and their states, nesting, stale picks,
// granted sources, stat arithmetic and key prefixes. Needs no dependencies.
// Exits non-zero on any failure.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

const ctx = { console };
vm.createContext(ctx);
['src/js/constants.js', 'src/js/tags.js', 'src/js/effects.js'].forEach(file => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
});
const T = name => vm.runInContext(name, ctx);
const collect = T('collectTagEffects');
const applyStat = T('applyStatEffects');
const isUnder = T('isEffectKeyUnder');
const fingerprint = T('getTagChoiceFingerprint');
const parse = T('parseTagString');

let failures = 0;
let passes = 0;
function check(isOk, label, detail = '') {
  if (isOk) {
    passes++;
    return;
  }
  failures++;
  console.log(`FAIL ${label}${detail ? `\n     ${detail}` : ''}`);
}
const json = x => JSON.stringify(x);
const source = (description, cardKey = 'species:hb_t') => ({ cardKey, label: 'Test Trait', description });
const fpOf = text => fingerprint(parse(text).children.find(n => n.type === 'tag'));
const strip = effects => effects.map(({ label, cardKey, ...rest }) => rest);

// ─── PLAIN EFFECTS ───

{
  const r = collect(
    [source('You gain /stat{op: add, stat: str, value: 1} and /prof{what: @skill:arcana, level: expertise}.')],
    {},
  );
  check(
    json(strip(r.effects)) ===
      json([
        { key: 'species:hb_t:1', kind: 'stat', stat: 'str', op: 'add', value: 1, max: null },
        { key: 'species:hb_t:3', kind: 'prof', refKind: 'skill', id: 'arcana', level: 2 },
      ]),
    'stat and prof effects, keyed by child index',
    json(strip(r.effects)),
  );
  check(r.effects[0].label === 'Test Trait', 'an effect carries its source label');
}

{
  const r = collect([source('/grant{what: @item:rope, count: 2} /grant{what: @spell:mending, prepared: always}')], {});
  check(r.effects.length === 2 && r.effects[0].count === 2 && r.effects[1].prepared === 'always', 'grant fields');
}

{
  const r = collect([source('A bare @spell:mending in prose does nothing.')], {});
  check(r.effects.length === 0, 'a bare ref in prose is a link, not an effect');
}

{
  const r = collect([source('/stat{op: add, stat: str} /choice{count: 1, options: []}')], {});
  check(r.effects.length === 0 && !Object.keys(r.choices).length, 'a tag with problems does nothing');
}

// ─── CHOICES ───

const CHOICE = '/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, @spell:mending]}';
const KEY = 'species:hb_t:0';

{
  const r = collect([source(CHOICE)], {});
  check(r.choices[KEY]?.status === 'open' && r.effects.length === 0, 'an unpicked choice is open and does nothing');
}

{
  const r = collect([source(CHOICE)], { [KEY]: { picks: [0], fp: fpOf(CHOICE) } });
  check(r.choices[KEY].status === 'made', 'a full pick is made');
  check(
    json(strip(r.effects)) === json([{ key: `${KEY}.0`, kind: 'stat', stat: 'str', op: 'add', value: 1, max: null }]),
    'the picked option takes effect under the option key',
    json(strip(r.effects)),
  );
}

{
  const r = collect([source(CHOICE)], { [KEY]: { picks: [1], fp: fpOf(CHOICE) } });
  check(
    r.effects[0]?.kind === 'grant' && r.effects[0].refKind === 'spell' && r.effects[0].id === 'mending',
    'a bare grantable ref in a choice means grant it',
  );
}

{
  const text = '/choice{count: 2, options: [@skill:arcana, @skill:history, @skill:nature]}';
  const r = collect([source(text)], { [KEY]: { picks: [2], fp: fpOf(text) } });
  check(r.choices[KEY].status === 'partial', 'fewer picks than the count is partial');
  check(
    r.effects[0]?.kind === 'prof' && r.effects[0].id === 'nature' && r.effects[0].level === 1,
    'a bare proficiency ref in a choice means proficient',
  );
}

{
  const r = collect([source(CHOICE)], { [KEY]: { picks: [0], fp: 'elsewhere' } });
  check(
    r.choices[KEY].status === 'stale' && r.effects.length === 0,
    'a pick under another fingerprint is stale and does nothing',
  );
}

{
  const edited = CHOICE.replace('value: 1', 'value: 2');
  check(fpOf(edited) !== fpOf(CHOICE), 'editing an option changes the fingerprint');
  check(fpOf(CHOICE.replace('count: 1', 'count: 2')) !== fpOf(CHOICE), 'editing the count changes the fingerprint');
}

{
  const r = collect([source(CHOICE)], { [KEY]: { picks: [0, 1, 7, 'x'], fp: fpOf(CHOICE) } });
  check(json(r.choices[KEY].picks) === json([0]), 'picks are trimmed to valid indexes and the count');
}

// ─── NESTING ───

{
  const text =
    '/choice{count: 1, options: [/choice{count: 1, options: [@spell:light, @spell:mending]}, /stat{op: add, stat: dex, value: 1}]}';
  const nestedText = '/choice{count: 1, options: [@spell:light, @spell:mending]}';
  const saved = { [KEY]: { picks: [0], fp: fpOf(text) } };
  let r = collect([source(text)], saved);
  check(r.choices[`${KEY}.0`]?.status === 'open', 'picking an option that is a choice opens the nested choice');
  check(r.effects.length === 0, 'an open nested choice does nothing yet');

  saved[`${KEY}.0`] = { picks: [1], fp: fpOf(nestedText) };
  r = collect([source(text)], saved);
  check(
    r.effects[0]?.key === `${KEY}.0.1` && r.effects[0].id === 'mending',
    'a nested pick takes effect under its path',
    json(strip(r.effects)),
  );

  r = collect([source(text)], { [KEY]: { picks: [1], fp: fpOf(text) }, [`${KEY}.0`]: saved[`${KEY}.0`] });
  check(!r.choices[`${KEY}.0`], 'a nested choice under an unpicked option is not reached');
}

// ─── GRANTED SOURCES ───

{
  const feats = { tough: '/stat{op: add, stat: hp-max, value: 2}', loop: '/grant{what: @feat:loop}' };
  const getGranted = effect =>
    effect.refKind === 'feat' && feats[effect.id]
      ? { cardKey: `feat:${effect.key}`, label: effect.id, description: feats[effect.id], row: { isFeat: true } }
      : null;

  let r = collect([source('/grant{what: @feat:tough}')], {}, getGranted);
  check(
    r.grantedSources.length === 1 && r.effects.some(e => e.key === 'feat:species:hb_t:0:0' && e.stat === 'hp-max'),
    'a granted feat is walked as its own source under feat:<grant key>',
    json(strip(r.effects)),
  );

  r = collect([source('/grant{what: @feat:loop}')], {}, getGranted);
  check(r.grantedSources.length === 1, 'a feat granting itself stops at once', String(r.grantedSources.length));
}

// ─── STAT ARITHMETIC ───

{
  const e = (op, value, max = null) => ({ op, value, max, label: 'X' });
  check(applyStat(15, [e('add', 1)]).total === 16, 'add');
  check(applyStat(15, [e('subtract', 2)]).total === 13, 'subtract');
  check(applyStat(19, [e('add', 2, 20)]).total === 20, 'an add stops at its max');
  check(applyStat(22, [e('add', 1, 20)]).total === 22, 'an add with a max never pulls a higher score down');
  check(applyStat(15, [e('set', 19)]).total === 19, 'set raises');
  check(applyStat(20, [e('set', 19)]).total === 20, 'set never lowers');
  check(applyStat(29, [e('add', 5)], { min: 0, max: 30 }).total === 30, 'clamped to the range');
  check(
    json(applyStat(15, [e('add', 1), e('set', 19)]).lines) === json(['+1 X', 'Becomes 19 · X']),
    'one line per effect',
  );
}

// ─── KEY PREFIXES ───

{
  check(isUnder('class:x:0.1', 'class:x:0.1'), 'a key is under itself');
  check(isUnder('class:x:0.1.2', 'class:x:0.1'), 'a nested option is under its option');
  check(!isUnder('class:x:0.10', 'class:x:0.1'), 'option 10 is not under option 1');
  check(!isUnder('class:x:1', 'class:x:0'), 'a sibling tag is not under another');
  check(isUnder('feat:class:x:0.1', 'class:x:0.1'), 'a feat a pick granted is under it');
  check(isUnder('feat:class:x:0.1:3.0', 'class:x:0.1'), "that feat's own tag picks are under it too");
  check(isUnder('feat:class:asi:0', 'feat:class:asi'), "a feat card's tag picks are under its card key");
  check(!isUnder('class:asi', 'feat:class:asi'), 'the granting card is not under the feat card');
}

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
