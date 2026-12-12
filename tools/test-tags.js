// =============================================================================
// TEST-TAGS — checks the tag language in src/js/tags.js (run: node tools/test-tags.js)
// =============================================================================
'use strict';

// Loads constants.js and tags.js into one vm context, the way the browser shares
// globals between classic scripts, then checks round trips, hostile input, type
// rules, and that no existing data file's prose is mistaken for a tag. Needs no
// dependencies. Exits non-zero on any failure.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const FUZZ_CASES = 3000;

const ctx = { console };
vm.createContext(ctx);
['src/js/constants.js', 'src/js/tags.js'].forEach(file => {
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
});
const T = name => vm.runInContext(name, ctx);
const parse = T('parseTagString');
const serialize = T('serializeTagTree');
const canFieldAccept = T('canFieldAccept');
const getTagProblems = T('getTagProblems');
const getTagNamesAcceptedBy = T('getTagNamesAcceptedBy');
const getRefKindsAcceptedBy = T('getRefKindsAcceptedBy');
const getTagFieldDef = T('getTagFieldDef');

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
const kinds = doc => doc.children.map(n => n.type);
const countType = (doc, type) => doc.children.filter(n => n.type === type).length;

// The canonical string for `s`, and a check that it reads back to the same tree.
function checkRoundTrip(s, label) {
  const tree = parse(s);
  const out = serialize(tree);
  check(json(parse(out)) === json(tree), `round trip: ${label}`, `${s}\n     → ${out}`);
  check(serialize(parse(out)) === out, `idempotent: ${label}`, out);
  return { tree, out };
}

// ─── ROUND TRIPS ───

const CANONICAL = [
  '/stat{op: add, stat: str, value: 1}',
  '/stat{op: set, stat: speed, value: 35, max: 40}',
  '/stat{op: add, stat: ac, value: -1}',
  '/grant{what: @spell:mending}',
  '/grant{what: @spell:mending, prepared: always, uses: 1}',
  '/grant{what: @item:rope, count: 2}',
  '/prof{what: @skill:arcana, level: expertise}',
  '/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, /stat{op: add, stat: dex, value: 1}]}',
  '/choice{count: 2, options: [@skill:arcana, @skill:history, @skill:nature, @skill:religion]}',
  '/choice{count: 1, options: [/choice{count: 2, options: [@spell:a, @spell:b, @spell:c]}, @feat:alert]}',
  '/choice{count: 1, options: []}',
  '/choice{}',
  'You learn the @spell:mending cantrip.',
  '@item:"odd id, with: stuff"',
  'Prose, then /grant{what: @feat:alert} and more prose.',
];
CANONICAL.forEach(s => {
  const { tree, out } = checkRoundTrip(s, s);
  check(out === s, `canonical unchanged: ${s}`, out);
  check(!tree.children.some(n => n.type === 'invalid'), `no invalid nodes: ${s}`, json(tree));
});

// Loose spacing and field order canonicalise.
check(
  serialize(parse('/stat{ value:1 ,stat : str,op:add }')) === '/stat{op: add, stat: str, value: 1}',
  'fields canonicalise to schema order',
);
check(
  serialize(parse('/stat{op: add, stat: str, value: 007}')) === '/stat{op: add, stat: str, value: 7}',
  'numbers canonicalise',
);
check(serialize(parse('@spell:"mending"')) === '@spell:mending', 'a bare-safe quoted id loses its quotes');

const nested = parse('/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, @spell:mending]}').children[0];
check(
  nested.type === 'tag' &&
    nested.fields.options.items[0].type === 'tag' &&
    nested.fields.options.items[1].kind === 'spell',
  'nested tree shape',
);

// ─── PROSE STAYS PROSE ───

[
  'and/or',
  'Pay @ 5 gp each',
  'mail me@example.com',
  '1/2 of your speed',
  'https://example.com/a/b',
  '@spell without a colon',
  '@unknown:thing',
  '/unknown{a: 1}',
  '/Stat{op: add}',
  'a / b { c }',
  'C:\\path\\to',
  'back\\slash',
  'trailing \\',
  '\\\\',
  '{ braces } [ and ] "quotes"',
].forEach(s => {
  const tree = parse(s);
  check(json(kinds(tree)) === '["text"]' && serialize(tree) === s, `prose untouched: ${s}`, json(tree));
});

// ─── ESCAPES ───

[
  ['\\/stat{op: add, stat: str, value: 1}', ['text'], '/stat{op: add, stat: str, value: 1}'],
  ['\\@spell:mending', ['text'], '@spell:mending'],
  ['\\\\/grant{what: @feat:alert}', ['text', 'tag'], '\\'],
  ['\\\\\\@spell:x', ['text'], '\\@spell:x'],
].forEach(([s, expectKinds, firstText]) => {
  const tree = parse(s);
  check(json(kinds(tree)) === json(expectKinds), `escape kinds: ${s}`, json(tree));
  check(tree.children[0].text === firstText, `escape text: ${s}`, json(tree.children[0]));
  check(serialize(tree) === s, `escape round trip: ${s}`, serialize(tree));
});
// A text node ending in a backslash, right before a real tag.
const trailing = { type: 'doc', children: [{ type: 'text', text: 'a\\' }, parse('@spell:x').children[0]] };
check(json(parse(serialize(trailing))) === json(trailing), 'trailing backslash before a tag survives');

// ─── HOSTILE INPUT ───

function checkInvalid(s, label, expectRaw = null) {
  let tree;
  try {
    tree = parse(s);
  } catch (e) {
    check(false, `never throws: ${label}`, e.stack);
    return null;
  }
  const invalid = tree.children.find(n => n.type === 'invalid');
  check(!!invalid, `invalid node: ${label}`, json(tree).slice(0, 300));
  if (invalid && expectRaw !== null) check(invalid.raw === expectRaw, `invalid raw: ${label}`, json(invalid.raw));
  check(serialize(tree) === s, `invalid round trip: ${label}`);
  return tree;
}

checkInvalid('/stat{op: add', 'unclosed brace', '/stat{');
checkInvalid('/stat{op: add, stat: str, value: 1', 'unclosed brace with fields', '/stat{');
checkInvalid('Before /stat{op: add,} after', 'trailing comma', '/stat{op: add,}');
checkInvalid('/stat{bogus: 1}', 'unknown field', '/stat{bogus: 1}');
checkInvalid('/stat{op: add, op: set}', 'duplicate field', '/stat{op: add, op: set}');
checkInvalid('/grant{what: /nope{}}', 'unknown nested tag');
checkInvalid('/grant{what: "unclosed}', 'unclosed string', '/grant{');
checkInvalid('@spell: nothing', 'ref with no id', '@spell:');
checkInvalid('/choice{count: 1, options: [@spell:a, @spell:b}', 'unbalanced list');

const deep = '/choice{count: 1, options: ['.repeat(50) + '@spell:x' + ']}'.repeat(50);
checkInvalid(deep, 'depth 50');
const sixDeep = '/choice{count: 1, options: ['.repeat(6) + '@spell:x' + ']}'.repeat(6);
check(countType(parse(sixDeep), 'tag') === 1, 'depth 6 is allowed');
const sevenDeep = '/choice{count: 1, options: ['.repeat(7) + '@spell:x' + ']}'.repeat(7);
check(countType(parse(sevenDeep), 'invalid') === 1, 'depth 7 is refused');
checkInvalid('/grant{what: ' + '['.repeat(40) + ']'.repeat(40) + '}', 'deep plain lists');

const many = Array.from({ length: 300 }, () => '/stat{op: add, stat: str, value: 1}').join(' ');
const manyTree = parse(many);
check(
  countType(manyTree, 'tag') === 200 && countType(manyTree, 'invalid') === 100,
  '200 tags per string, the rest raw',
  `${countType(manyTree, 'tag')} tags, ${countType(manyTree, 'invalid')} invalid`,
);
check(serialize(manyTree) === many, '300 tags round trip');

const js = parse('/grant{what: @item:"javascript:alert(1)"} /stat{op: "javascript:alert(1)", stat: str, value: 1}');
check(js.children[0].fields.what.id === 'javascript:alert(1)', 'javascript: in a ref id is just data');
check(js.children[2].fields.op.value === 'javascript:alert(1)', 'javascript: in a string is just data');
check(getTagProblems(js.children[2]).length > 0, 'a nonsense op is a type problem, not a crash');

// Megabyte strings: one of plain prose with tag-like noise, one of an unclosed string.
const noise = 'lorem /stat{ ipsum @spell: [ "quote { } /choice{count: 1, @ and/or \\ '.repeat(15000);
let started = Date.now();
const noiseTree = parse(noise);
check(Date.now() - started < 3000, 'megabyte noise parses quickly', `${Date.now() - started} ms`);
check(serialize(noiseTree) === noise, 'megabyte noise round trips');
const unclosed = '/grant{what: @item:"' + 'x'.repeat(1_000_000);
started = Date.now();
check(serialize(parse(unclosed)) === unclosed, 'megabyte unclosed string round trips');
check(Date.now() - started < 3000, 'megabyte unclosed string is quick', `${Date.now() - started} ms`);

// ─── FUZZ ───
// Random strings from tag-ish pieces: parsing never throws, and the canonical
// form is stable. A string with no tags or refs comes back byte for byte.

const PIECES = [
  '/',
  '@',
  '\\',
  '{',
  '}',
  '[',
  ']',
  ':',
  ',',
  '"',
  ' ',
  '\n',
  'a',
  '1',
  '-1',
  'stat',
  'choice',
  'grant',
  'prof',
  'spell',
  'skill',
  'op',
  'add',
  'str',
  'value',
  'count',
  'options',
  'what',
  '/stat{',
  '@spell:',
  '/choice{count: 1, options: [',
  'level: expertise',
  '/prof{what: @skill:arcana, level: proficient}',
];
let seed = 12345;
const random = n => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
};
for (let c = 0; c < FUZZ_CASES; c++) {
  let s = '';
  const len = 1 + random(40);
  for (let i = 0; i < len; i++) s += PIECES[random(PIECES.length)];
  let tree;
  try {
    tree = parse(s);
  } catch (e) {
    check(false, 'fuzz never throws', `${json(s)}\n     ${e.stack}`);
    continue;
  }
  const out = serialize(tree);
  if (json(parse(out)) !== json(tree)) {
    check(false, 'fuzz round trip', json(s));
    continue;
  }
  if (serialize(parse(out)) !== out) {
    check(false, 'fuzz idempotent', json(s));
    continue;
  }
  if (!tree.children.some(n => n.type === 'tag' || n.type === 'ref') && out !== s) {
    check(false, 'fuzz prose byte for byte', `${json(s)}\n     → ${json(out)}`);
    continue;
  }
  passes++;
}

// ─── TYPES ───

const tagOf = s => parse(s).children[0];
const choiceNode = tagOf('/choice{count: 1, options: [@spell:a]}');
check(!canFieldAccept('stat', 'value', choiceNode), 'a /choice is not a /stat value');
check(!canFieldAccept('prof', 'what', tagOf('@spell:mending')), 'an @spell is not a /prof target');
check(canFieldAccept('prof', 'what', tagOf('@skill:arcana')), 'an @skill is a /prof target');
check(
  canFieldAccept(
    'choice',
    'options',
    parse('/choice{options: [@skill:arcana, @spell:x, /stat{op: add, stat: str, value: 1}]}').children[0].fields
      .options,
  ),
  'a choice offers refs and effect tags',
);
check(
  !canFieldAccept('choice', 'options', parse('/choice{options: [@class:wizard]}').children[0].fields.options),
  'a choice cannot offer a class',
);
check(!canFieldAccept('stat', 'stat', { type: 'word', value: 'luck' }), 'an unknown stat is refused');
check(!canFieldAccept('choice', 'count', { type: 'number', value: 0 }), 'count must be 1 or more');
check(canFieldAccept('stat', 'value', { type: 'number', value: -2 }), 'a stat value may be negative');
check(
  !canFieldAccept('grant', 'prepared', { type: 'word', value: 'always' }, tagOf('/grant{what: @item:rope}')),
  'prepared does not apply to an item grant',
);
check(
  json(getTagNamesAcceptedBy(getTagFieldDef('choice', 'options').type)) === '["choice","stat","grant","prof"]',
  'every starting tag is an option',
);
check(
  json(getRefKindsAcceptedBy(getTagFieldDef('prof', 'what').type)) ===
    '["skill","save","armor","weapon","tool","language"]',
  'the /prof slot offers only proficiency kinds',
);

const problemsOf = s => getTagProblems(tagOf(s)).map(p => p.message);
check(problemsOf('/stat{op: add, stat: str, value: 1}').length === 0, 'a sound /stat has no problems');
check(problemsOf('/stat{op: add}').length === 2, 'missing stat and value', json(problemsOf('/stat{op: add}')));
check(
  problemsOf('/choice{count: 3, options: [@spell:a, @spell:b]}').some(m => m.includes('3 picks')),
  'count larger than its options',
);
check(
  problemsOf('/choice{count: 1, options: []}').some(m => m.includes('no options')),
  'an empty choice',
);
check(
  problemsOf('/grant{what: @item:rope, prepared: always}').some(m => m.includes('only applies')),
  'prepared on an item',
);
const nestedProblems = getTagProblems(tagOf('/choice{count: 1, options: [/stat{op: add}]}'));
check(
  nestedProblems.length === 2 && json(nestedProblems[0].path) === '["options",0,"stat"]',
  'nested problems carry their path',
  json(nestedProblems),
);

// ─── EXISTING DATA ───
// No prose the app ships may be mistaken for a tag, or change on a round trip.

const readJson = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const asText = d =>
  Array.isArray(d) ? d.map(b => (Array.isArray(b) ? b.join('\n') : String(b))).join('\n\n') : String(d ?? '');
const descriptions = [];
const add = (where, d) => descriptions.push({ where, text: asText(d) });

readJson('data/classes.json').classes.forEach(c => {
  c.features.forEach(f => add(`class ${f.id}`, f.description));
  (c.subclasses ?? []).forEach(sc => sc.features.forEach(f => add(`subclass ${f.id}`, f.description)));
});
readJson('data/species.json').species.forEach(s => s.traits.forEach(t => add(`trait ${t.id}`, t.description)));
readJson('data/feats.json').feats.forEach(f => add(`feat ${f.id}`, f.description));
readJson('data/spells.json').spells.forEach(s => add(`spell ${s.id}`, s.description));
readJson('data/statuses.json').statuses.forEach(s => add(`status ${s.id}`, s.description));
readJson('data/magic-items.json').items.forEach(i => add(`magic item ${i.id}`, i.description));
_readCsvRows(path.join(ROOT, 'data/items.csv')).forEach(row => add(`item ${row.name}`, row.description));

let dataProblems = 0;
descriptions.forEach(({ where, text }) => {
  const tree = parse(text);
  const isPlain = tree.children.every(n => n.type === 'text');
  if (!isPlain || serialize(tree) !== text) {
    dataProblems++;
    if (dataProblems <= 10)
      console.log(`     data: ${where} → ${json(tree.children.filter(n => n.type !== 'text')).slice(0, 200)}`);
  }
});
check(
  dataProblems === 0,
  `${descriptions.length} shipped descriptions parse as plain prose`,
  `${dataProblems} did not`,
);
check(descriptions.length > 1000, 'the data scan found the descriptions', `${descriptions.length} found`);

// A minimal RFC 4180 reader: quoted fields, doubled quotes, newlines in quotes.
function _readCsvRows(file) {
  const src = fs.readFileSync(file, 'utf8');
  const rows = [];
  let row = [];
  let field = '';
  let isQuoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (isQuoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') isQuoted = false;
      else field += c;
    } else if (c === '"') isQuoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

// ─── RESULT ───

console.log(`${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
