// ─── tags.test.ts ───
// The tag language: the root tools/test-tags.js cases (the spec), then seeded
// random strings parsed, serialized and type-checked against the root tags.js.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import {
  canFieldAccept,
  getRefKindsAcceptedBy,
  getTagFieldDef,
  getTagNamesAcceptedBy,
  getTagProblems,
  getTagTreeNodes,
  parseTagString,
  serializeTagTree,
  type TagDoc,
  type TagNode,
} from './tags.ts';
import { createRandom, pick, pickInt } from './test-support/random.ts';
import { loadRootScripts, toPlainData } from './test-support/root-app.ts';
import { collectShippedDescriptions } from './test-support/shipped-data.ts';

const FUZZ_CASES = 3000;
const PARITY_CASES = 3000;

const kinds = (doc: TagDoc) => doc.children.map(n => n.type);
const countType = (doc: TagDoc, type: string) => doc.children.filter(n => n.type === type).length;
const tagOf = (s: string) => parseTagString(s).children[0] as TagNode;

// The canonical string for `s`, checked to read back to the same tree.
function assertRoundTrip(s: string): { tree: TagDoc; out: string } {
  const tree = parseTagString(s);
  const out = serializeTagTree(tree);
  assert.deepEqual(parseTagString(out), tree, `round trip: ${s} → ${out}`);
  assert.equal(serializeTagTree(parseTagString(out)), out, `idempotent: ${out}`);
  return { tree, out };
}

// ─── THE ROOT SPEC ───

describe('tag round trips', () => {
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

  it('keeps canonical strings unchanged, with no invalid nodes', () => {
    CANONICAL.forEach(s => {
      const { tree, out } = assertRoundTrip(s);
      assert.equal(out, s);
      assert.ok(!tree.children.some(n => n.type === 'invalid'), s);
    });
  });

  it('canonicalises spacing, field order, numbers and needless quotes', () => {
    assert.equal(
      serializeTagTree(parseTagString('/stat{ value:1 ,stat : str,op:add }')),
      '/stat{op: add, stat: str, value: 1}',
    );
    assert.equal(
      serializeTagTree(parseTagString('/stat{op: add, stat: str, value: 007}')),
      '/stat{op: add, stat: str, value: 7}',
    );
    assert.equal(serializeTagTree(parseTagString('@spell:"mending"')), '@spell:mending');
  });

  it('builds the nested tree shape', () => {
    const nested = tagOf('/choice{count: 1, options: [/stat{op: add, stat: str, value: 1}, @spell:mending]}');
    const options = nested.fields.options;
    assert.ok(options?.type === 'list');
    assert.equal(options.items[0].type, 'tag');
    assert.ok(options.items[1].type === 'ref' && options.items[1].kind === 'spell');
  });
});

describe('tag prose and escapes', () => {
  it('leaves prose untouched', () => {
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
      '/constructor{a: 1}',
      '@constructor:x',
    ].forEach(s => {
      const tree = parseTagString(s);
      assert.deepEqual(kinds(tree), ['text'], s);
      assert.equal(serializeTagTree(tree), s);
    });
  });

  it('reads backslash escapes', () => {
    const cases: [string, string[], string][] = [
      ['\\/stat{op: add, stat: str, value: 1}', ['text'], '/stat{op: add, stat: str, value: 1}'],
      ['\\@spell:mending', ['text'], '@spell:mending'],
      ['\\\\/grant{what: @feat:alert}', ['text', 'tag'], '\\'],
      ['\\\\\\@spell:x', ['text'], '\\@spell:x'],
    ];
    cases.forEach(([s, expectKinds, firstText]) => {
      const tree = parseTagString(s);
      assert.deepEqual(kinds(tree), expectKinds, s);
      assert.deepEqual(tree.children[0], { type: 'text', text: firstText });
      assert.equal(serializeTagTree(tree), s);
    });
  });

  it('keeps a trailing backslash before a tag', () => {
    const trailing: TagDoc = {
      type: 'doc',
      children: [{ type: 'text', text: 'a\\' }, parseTagString('@spell:x').children[0]],
    };
    assert.deepEqual(parseTagString(serializeTagTree(trailing)), trailing);
  });
});

describe('hostile tag input', () => {
  function assertInvalid(s: string, expectRaw: string | null = null): TagDoc {
    const tree = parseTagString(s);
    const invalid = tree.children.find(n => n.type === 'invalid');
    assert.ok(invalid, `invalid node: ${s.slice(0, 80)}`);
    if (expectRaw !== null) assert.equal(invalid.raw, expectRaw);
    assert.equal(serializeTagTree(tree), s);
    return tree;
  }

  it('turns broken tags into invalid nodes that round trip', () => {
    assertInvalid('/stat{op: add', '/stat{');
    assertInvalid('/stat{op: add, stat: str, value: 1', '/stat{');
    assertInvalid('Before /stat{op: add,} after', '/stat{op: add,}');
    assertInvalid('/stat{bogus: 1}', '/stat{bogus: 1}');
    assertInvalid('/stat{op: add, op: set}', '/stat{op: add, op: set}');
    assertInvalid('/grant{what: /nope{}}');
    assertInvalid('/grant{what: "unclosed}', '/grant{');
    assertInvalid('@spell: nothing', '@spell:');
    assertInvalid('/choice{count: 1, options: [@spell:a, @spell:b}');
  });

  it('bounds nesting depth', () => {
    const nestTo = (n: number) => '/choice{count: 1, options: ['.repeat(n) + '@spell:x' + ']}'.repeat(n);
    assertInvalid(nestTo(50));
    assert.equal(countType(parseTagString(nestTo(6)), 'tag'), 1);
    assert.equal(countType(parseTagString(nestTo(7)), 'invalid'), 1);
    assertInvalid('/grant{what: ' + '['.repeat(40) + ']'.repeat(40) + '}');
  });

  it('parses 200 tags per string and leaves the rest raw', () => {
    const many = Array.from({ length: 300 }, () => '/stat{op: add, stat: str, value: 1}').join(' ');
    const tree = parseTagString(many);
    assert.equal(countType(tree, 'tag'), 200);
    assert.equal(countType(tree, 'invalid'), 100);
    assert.equal(serializeTagTree(tree), many);
  });

  it('treats javascript: as plain data', () => {
    const tree = parseTagString(
      '/grant{what: @item:"javascript:alert(1)"} /stat{op: "javascript:alert(1)", stat: str, value: 1}',
    );
    const grant = tree.children[0] as TagNode;
    const stat = tree.children[2] as TagNode;
    assert.deepEqual(grant.fields.what, { type: 'ref', kind: 'item', id: 'javascript:alert(1)' });
    assert.deepEqual(stat.fields.op, { type: 'word', value: 'javascript:alert(1)' });
    assert.ok(getTagProblems(stat).length > 0);
  });

  it('parses megabyte strings quickly', () => {
    const noise = 'lorem /stat{ ipsum @spell: [ "quote { } /choice{count: 1, @ and/or \\ '.repeat(15000);
    let started = Date.now();
    assert.equal(serializeTagTree(parseTagString(noise)), noise);
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
    const unclosed = '/grant{what: @item:"' + 'x'.repeat(1_000_000);
    started = Date.now();
    assert.equal(serializeTagTree(parseTagString(unclosed)), unclosed);
    assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
  });
});

// Random strings from tag-ish pieces.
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
  '/grant{what: @item:rope, count: 2}',
  'max: 20',
  '@feat:alert',
];

// Parity also tries the edges the spec's pieces don't reach: long digit runs,
// odd quoting and every tag's fields.
const PARITY_PIECES = [
  ...PIECES,
  '123456789',
  '1234567890',
  '-0',
  '007',
  '\\"',
  '"a\\"b"',
  'max: ',
  'prepared: always',
  'uses: 0',
  '@item:"x y"',
  '/grant{what: ',
  '/stat{op: set, stat: hp-max, value: ',
];

function createRandomTagString(random: () => number, pieces: readonly string[] = PIECES): string {
  let s = '';
  const length = pickInt(random, 1, 40);
  for (let i = 0; i < length; i++) s += pick(random, pieces);
  return s;
}

describe('tag fuzz', () => {
  it('never throws, and the canonical form is stable', () => {
    for (let seed = 1; seed <= FUZZ_CASES; seed++) {
      const s = createRandomTagString(createRandom(seed));
      const tree = parseTagString(s);
      const out = serializeTagTree(tree);
      assert.ok(isDeepStrictEqual(parseTagString(out), tree), `round trip, seed ${seed}: ${JSON.stringify(s)}`);
      assert.equal(serializeTagTree(parseTagString(out)), out, `idempotent, seed ${seed}`);
      if (!tree.children.some(n => n.type === 'tag' || n.type === 'ref')) {
        assert.equal(out, s, `prose byte for byte, seed ${seed}`);
      }
    }
  });
});

describe('tag types', () => {
  it('accepts values by field type', () => {
    assert.ok(!canFieldAccept('stat', 'value', tagOf('/choice{count: 1, options: [@spell:a]}')));
    assert.ok(!canFieldAccept('prof', 'what', parseTagString('@spell:mending').children[0]));
    assert.ok(canFieldAccept('prof', 'what', parseTagString('@skill:arcana').children[0]));
    assert.ok(
      canFieldAccept(
        'choice',
        'options',
        tagOf('/choice{options: [@skill:arcana, @spell:x, /stat{op: add, stat: str, value: 1}]}').fields.options,
      ),
    );
    assert.ok(!canFieldAccept('choice', 'options', tagOf('/choice{options: [@class:wizard]}').fields.options));
    assert.ok(!canFieldAccept('stat', 'stat', { type: 'word', value: 'luck' }));
    assert.ok(!canFieldAccept('choice', 'count', { type: 'number', value: 0 }));
    assert.ok(canFieldAccept('stat', 'value', { type: 'number', value: -2 }));
    assert.ok(
      !canFieldAccept('grant', 'prepared', { type: 'word', value: 'always' }, tagOf('/grant{what: @item:rope}')),
    );
  });

  it('offers only fitting tags and ref kinds in a slot', () => {
    assert.deepEqual(getTagNamesAcceptedBy(getTagFieldDef('choice', 'options')!.type), [
      'choice',
      'stat',
      'grant',
      'prof',
    ]);
    assert.deepEqual(getRefKindsAcceptedBy(getTagFieldDef('prof', 'what')!.type), [
      'skill',
      'save',
      'armor',
      'weapon',
      'tool',
      'language',
    ]);
  });

  it('reports problems with their paths', () => {
    const problemsOf = (s: string) => getTagProblems(tagOf(s)).map(p => p.message);
    assert.equal(problemsOf('/stat{op: add, stat: str, value: 1}').length, 0);
    assert.equal(problemsOf('/stat{op: add}').length, 2);
    assert.ok(problemsOf('/choice{count: 3, options: [@spell:a, @spell:b]}').some(m => m.includes('3 picks')));
    assert.ok(problemsOf('/choice{count: 1, options: []}').some(m => m.includes('no options')));
    assert.ok(problemsOf('/grant{what: @item:rope, prepared: always}').some(m => m.includes('only applies')));
    const nested = getTagProblems(tagOf('/choice{count: 1, options: [/stat{op: add}]}'));
    assert.equal(nested.length, 2);
    assert.deepEqual(nested[0].path, ['options', 0, 'stat']);
  });
});

// ─── SHIPPED DATA ───
// No prose the app ships may be mistaken for a tag, or change on a round trip.

describe('shipped data', () => {
  it('parses every shipped description as plain prose', () => {
    const descriptions = collectShippedDescriptions();
    assert.ok(descriptions.length > 1000, `${descriptions.length} found`);
    descriptions.forEach(({ where, text }) => {
      const tree = parseTagString(text);
      assert.ok(
        tree.children.every(n => n.type === 'text'),
        where,
      );
      assert.equal(serializeTagTree(tree), text, where);
    });
  });
});

// ─── PARITY WITH THE ROOT PARSER ───

type RootTagFunctions = {
  parseTagString: (raw: unknown) => unknown;
  serializeTagTree: (doc: unknown) => string;
  getTagProblems: (node: unknown) => unknown;
};

describe('parity with the root tags.js', () => {
  const root = loadRootScripts(['constants.js', 'tags.js']) as unknown as RootTagFunctions;

  it('parses, serializes and type-checks random strings identically', () => {
    for (let seed = 1; seed <= PARITY_CASES; seed++) {
      const s = createRandomTagString(createRandom(seed + 100_000), PARITY_PIECES);
      const ours = parseTagString(s);
      const theirs = toPlainData(root.parseTagString(s));
      assert.ok(isDeepStrictEqual(toPlainData(ours), theirs), `parse, seed ${seed}: ${JSON.stringify(s)}`);
      assert.equal(serializeTagTree(ours), root.serializeTagTree(theirs), `serialize, seed ${seed}`);
      getTagTreeNodes(ours).forEach(({ node, path }) => {
        if (node.type !== 'tag') return;
        const theirProblems = toPlainData(root.getTagProblems(node));
        assert.ok(
          isDeepStrictEqual(getTagProblems(node), theirProblems),
          `problems at ${path.join('.')}, seed ${seed}`,
        );
      });
    }
  });
});
