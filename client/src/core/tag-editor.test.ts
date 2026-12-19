// ─── tag-editor.test.ts ───
// The tag editor's text box over random documents and edits (typing, deleting,
// pasting, beside and through chips), its menu and default tags against the root
// tag-menu.js and tag-editor-chips.js, and undo.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createRefIndex } from './refs.ts';
import {
  applyEditorText,
  createDefaultTagNode,
  createEditorHistory,
  createMenuNode,
  getCaretOutsideSpan,
  getEditorDisplay,
  getEditorRuns,
  getEditorValue,
  getFieldAccepts,
  getSelectedDoc,
  getSpanAtCaret,
  getTagMenuItems,
  getTriggerQuery,
  insertEditorNode,
  moveEditorHistory,
  PROSE_ACCEPTS,
  pushEditorStep,
  replaceEditorChip,
  setTagValueAt,
  type EditorDisplay,
  type EditorSelection,
} from './tag-editor.ts';
import {
  getTagFieldDef,
  parseTagString,
  TAG_REGISTRY,
  type TagDoc,
  type TagName,
  type TagNode,
  type TagValue,
} from './tags.ts';
import { DEFAULT_DATA } from './test-support/random-characters.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, toPlainData } from './test-support/root-app.ts';

const CASES = 2000;
const REFS = createRefIndex({ data: DEFAULT_DATA, templates: {} });
const lookUpName = (kind: string, id: string) => REFS.resolveRef(kind, id)?.name ?? null;

const show = (doc: TagDoc) => getEditorDisplay(doc, lookUpName);
const at = (caret: number): EditorSelection => ({ start: caret, end: caret });
const type = (doc: TagDoc, text: string, selection: EditorSelection) => {
  const display = show(doc);
  const next = display.text.slice(0, selection.start) + text + display.text.slice(selection.end);
  return applyEditorText(doc, display, next, selection, lookUpName);
};

// ─── THE TEXT BOX ───

describe('the tag editor text box', () => {
  const doc = parseTagString('Gain /stat{op: add, stat: str, value: 1} and @spell:mending.');

  it('shows each chip as a label', () => {
    const { text, spans } = show(doc);
    assert.equal(spans.length, 2);
    assert.match(text, /^Gain ‹.*Strength.*› and ‹Mending›\.$/);
    assert.equal(text.slice(spans[1].start, spans[1].end), '‹Mending›');
  });

  it('types prose beside chips, and after one the caret is inside', () => {
    const { spans } = show(doc);
    assert.equal(
      getEditorValue(type(doc, 'big ', at(5)).doc),
      'Gain big /stat{op: add, stat: str, value: 1} and @spell:mending.',
    );
    const inside = type(doc, 'x', at(spans[1].start + 3));
    const last = inside.doc.children.at(-1);
    assert.deepEqual(last, { type: 'text', text: 'x.' });
    assert.deepEqual(inside.selection, at(spans[1].end + 1));
  });

  it('selects a chip on the first Backspace and deletes it on the next', () => {
    const { text, spans } = show(doc);
    const first = type(doc, '', { start: spans[1].end - 1, end: spans[1].end });
    assert.notEqual(getEditorValue(first.doc), getEditorValue(doc), 'a selected range is deleted outright');

    const nextText = text.slice(0, spans[1].end - 1) + text.slice(spans[1].end);
    const nibble = applyEditorText(doc, show(doc), nextText, at(spans[1].end), lookUpName);
    assert.equal(nibble.doc, doc);
    assert.deepEqual(nibble.selection, { start: spans[1].start, end: spans[1].end });
    const gone = type(doc, '', nibble.selection);
    assert.equal(getEditorValue(gone.doc), 'Gain /stat{op: add, stat: str, value: 1} and .');
  });

  it('reads pasted tag syntax as tags and typed syntax as prose', () => {
    const empty = parseTagString('');
    const pasted = type(empty, 'See @spell:mending now', at(0));
    assert.deepEqual(
      pasted.doc.children.map(node => node.type),
      ['text', 'ref', 'text'],
    );
    assert.equal(pasted.selection.start, show(pasted.doc).text.length);

    let typed = { doc: empty, selection: at(0) };
    for (const char of '@spell:mending') typed = type(typed.doc, char, typed.selection);
    assert.deepEqual(
      typed.doc.children.map(node => node.type),
      ['text'],
    );
    assert.deepEqual(parseTagString(getEditorValue(typed.doc)), typed.doc, 'prose is escaped, so it reads back');
  });

  it('opens the menu only at the start of a word', () => {
    const start = parseTagString('and or');
    assert.equal(type(start, '/', at(4)).trigger, 4);
    assert.equal(type(start, '/', at(3)).trigger, null);
    assert.equal(type(doc, '@', at(show(doc).spans[0].end)).trigger, show(doc).spans[0].end);
    assert.equal(type(start, '/x', at(4)).trigger, null, 'not for a paste');

    const opened = type(type(start, '/', at(4)).doc, 's', at(5));
    const display = show(opened.doc);
    assert.equal(getTriggerQuery(display, 4, 6), '/s');
    assert.equal(getTriggerQuery(display, 4, 4), null);
    assert.equal(getTriggerQuery(display, 3, 5), null);
  });

  it('puts a pick in place of its query', () => {
    const start = parseTagString('Gain /st now');
    const picked = insertEditorNode(start, show(start), { start: 5, end: 8 }, createDefaultTagNode('stat'), lookUpName);
    assert.equal(getEditorValue(picked.doc), 'Gain /stat{op: add, value: 1} now');
    assert.equal(picked.index, 1);
    assert.equal(picked.caret, show(picked.doc).spans[0].end);
  });

  it('copies a selection as the syntax it stands for, with chips whole', () => {
    const { spans } = show(doc);
    const range = { start: 2, end: spans[0].start + 2 };
    assert.equal(getEditorValue(getSelectedDoc(doc, show(doc), range)), 'in /stat{op: add, stat: str, value: 1}');
    const rest = { start: spans[0].end, end: show(doc).text.length };
    assert.equal(getEditorValue(getSelectedDoc(doc, show(doc), rest)), ' and @spell:mending.');
  });

  it('steps the caret over a chip', () => {
    const [span] = show(doc).spans;
    assert.equal(getCaretOutsideSpan(span, span.end), span.start);
    assert.equal(getCaretOutsideSpan(span, span.start), span.end);
    assert.equal(getCaretOutsideSpan(span, 0), span.end);
  });

  it('cuts the text into prose and chips, each with its look', () => {
    const looks = (source: string) => {
      const parsed = parseTagString(source);
      return getEditorRuns(parsed, show(parsed), lookUpName).map(run => (run.type === 'chip' ? run.look : run.text));
    };
    assert.deepEqual(looks('Gain /stat{op: add, stat: str, value: 1} and @spell:mending.'), [
      'Gain ',
      'effect',
      ' and ',
      'ref',
      '.',
    ]);
    assert.deepEqual(looks('A /stat{bad and @spell:nothing-by-this-id, /prof{} x'), [
      'A ',
      'invalid',
      'bad and ',
      'missing-ref',
      ', ',
      'problem',
      ' x',
    ]);
  });

  it('merges the text a removed chip leaves', () => {
    assert.deepEqual(replaceEditorChip(doc, 1, null).children[0], { type: 'text', text: 'Gain  and ' });
  });
});

// ─── RANDOM EDITS ───

const PIECES = ['word ', ' ', '‹', '›', '\n', 'aa', '@spell:mending', '/stat{op: add, stat: str, value: 1}', '/stat{bad', '/choice{count: 1, options: [@skill:arcana]}']; // prettier-ignore

function createRandomText(random: Random, max: number): string {
  return Array.from({ length: pickInt(random, 0, max) }, () => pick(random, PIECES)).join('');
}

// The characters of the box that are prose, with every chip as one mark.
function getProse(display: EditorDisplay, from: number, to: number): string {
  let out = '';
  for (let i = from; i < to; i++) {
    const span = display.spans.find(s => i >= s.start && i < s.end);
    if (!span) out += display.text[i];
    else if (i === span.start || i === from) out += '\u0000';
  }
  return out;
}

describe('tag editor fuzz', () => {
  it('keeps everything outside an edit, and always saves what it shows', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const random = createRandom(seed);
      const doc = parseTagString(createRandomText(random, 10));
      const display = show(doc);
      const a = pickInt(random, 0, display.text.length);
      const b = random() < 0.5 ? a : pickInt(random, 0, display.text.length);
      const selection = { start: Math.min(a, b), end: Math.max(a, b) };
      const inserted = random() < 0.2 ? '' : createRandomText(random, 2);
      const change = type(doc, inserted, selection);
      const label = `seed ${seed}`;

      // What is saved parses back to the document on screen. A broken tag's raw text is
      // saved as it is, so the words after it may complete it.
      const isWhole = change.doc.children.every(node => node.type !== 'invalid');
      if (isWhole) assert.deepEqual(parseTagString(getEditorValue(change.doc)), change.doc, label);
      const after = show(change.doc);
      assert.ok(change.selection.end <= after.text.length, label);
      assert.equal(getSpanAtCaret(after, change.selection.start), null, `${label}: the caret is never in a chip`);
      const runs = getEditorRuns(change.doc, after, lookUpName);
      const drawn = runs.map(run => (run.type === 'chip' ? run.open + run.name + run.close : run.text)).join('');
      assert.equal(drawn, after.text, `${label}: the runs draw the box's text exactly`);

      // Prose outside the edit is untouched, and chips either stay whole or go whole.
      const start = display.spans.reduce(
        (s, span) => (selection.start > span.start && selection.start < span.end ? span.start : s),
        selection.start,
      );
      const isInsideChip = !!getSpanAtCaret(display, selection.start) && selection.start === selection.end;
      const keptBefore = isInsideChip ? getSpanAtCaret(display, selection.start)!.end : start;
      const prose = getProse(after, 0, after.text.length);
      assert.ok(prose.startsWith(getProse(display, 0, keptBefore)), `${label}: before`);
    }
  });

  it('keeps a link apart from words typed straight after it', () => {
    const doc = parseTagString('Cast @spell:mending');
    const typed = type(doc, 's-x', at(show(doc).text.length));
    assert.equal(getEditorValue(typed.doc), 'Cast @spell:"mending"s-x');
    assert.deepEqual(parseTagString(getEditorValue(typed.doc)), typed.doc);
  });

  it('keeps the nodes an edit does not touch', () => {
    const doc = parseTagString('@spell:mending aa @skill:arcana');
    const ours = type(doc, 'x', at(show(doc).spans[0].end + 2)).doc;
    assert.equal(ours.children[0], doc.children[0]);
    assert.equal(ours.children[2], doc.children[2]);
  });
});

// ─── FIELDS ───

describe('tag fields', () => {
  it('sets and clears values at a path without touching the old tag', () => {
    const tag = parseTagString('/choice{count: 1, options: [/stat{op: add, value: 1}]}').children[0] as TagNode;
    const word: TagValue = { type: 'word', value: 'dex' };
    const next = setTagValueAt(tag, ['options', 0, 'stat'], word);
    assert.equal(
      getEditorValue({ type: 'doc', children: [next] }),
      '/choice{count: 1, options: [/stat{op: add, stat: dex, value: 1}]}',
    );
    assert.equal(
      getEditorValue({ type: 'doc', children: [tag] }),
      '/choice{count: 1, options: [/stat{op: add, value: 1}]}',
    );
    const added = setTagValueAt(tag, ['options', 1], { type: 'ref', kind: 'skill', id: 'arcana' });
    assert.equal((added.fields.options as { items: unknown[] }).items.length, 2);
    const removed = setTagValueAt(added, ['options', 0], undefined);
    assert.equal((removed.fields.options as { items: unknown[] }).items.length, 1);
    assert.equal('count' in setTagValueAt(tag, ['count'], undefined).fields, false);
  });

  it('drops the fields that do not go with a new target', () => {
    const tag = parseTagString('/grant{what: @spell:mending, prepared: always}').children[0] as TagNode;
    const item = setTagValueAt(tag, ['what'], { type: 'ref', kind: 'item', id: 'rope' });
    assert.equal(getEditorValue({ type: 'doc', children: [item] }), '/grant{what: @item:rope}');
    const spell = setTagValueAt(tag, ['what'], { type: 'ref', kind: 'spell', id: 'light' });
    assert.equal('prepared' in spell.fields, true);
  });
});

// ─── THE MENU, AGAINST THE ROOT ───

type RootMenuItem = {
  isTag: boolean;
  name?: string;
  kind?: string;
  id?: string;
  label: string;
  detail: string;
  isHomebrew?: boolean;
  matchIndex: number;
  matchLength: number;
  group: string;
};

describe('tag menu parity with the root app', () => {
  const root = loadRootScripts(['constants.js', 'tags.js', 'tag-chips.js', 'tag-menu.js', 'tag-editor-chips.js'], {
    searchRefs: REFS.searchRefs,
  });
  const run = <T>(expression: string, ...args: unknown[]): T => {
    root.__args = args;
    return evaluateInRootScope<T>(root, expression);
  };
  // Both sides search our refs; the ref search has its own parity test.
  root.searchRefs = REFS.searchRefs;

  it('offers the same entries for a query anywhere one can go', () => {
    const fieldTypes = (Object.keys(TAG_REGISTRY) as TagName[]).flatMap(name =>
      TAG_REGISTRY[name].fields.map(field => getTagFieldDef(name, field.name)!.type),
    );
    const places = [PROSE_ACCEPTS, ...fieldTypes.map(getFieldAccepts)];
    const queries = [
      '',
      '/',
      '@',
      '/st',
      '@mend',
      'mend',
      '@spell:mend',
      'skill:',
      '@skill:ar',
      '/zzz',
      ' Pro',
      '@fire',
    ];
    places.forEach((accepts, place) =>
      queries.forEach(query => {
        const ours = getTagMenuItems(query, accepts, REFS.searchRefs);
        const theirs = run<RootMenuItem[]>('_getTagMenuItems(__args[0], __args[1])', query, accepts).map(item => ({
          group: item.group,
          label: item.isTag ? `/${item.name}` : item.label,
          detail: item.detail,
          isHomebrew: !!item.isHomebrew,
          matchIndex: item.matchIndex >= 0 && item.isTag ? item.matchIndex + 1 : item.matchIndex,
          matchLength: item.matchLength,
          pick: item.isTag ? { type: 'tag', name: item.name } : { type: 'ref', kind: item.kind, id: item.id },
        }));
        assert.deepEqual(toPlainData(ours), toPlainData(theirs), `place ${place}, “${query}”`);
      }),
    );
  });

  it('starts a tag with the same defaults', () => {
    (Object.keys(TAG_REGISTRY) as TagName[]).forEach(name => {
      assert.deepEqual(createDefaultTagNode(name), toPlainData(run('createDefaultTagNode(__args[0])', name)));
    });
    const [item] = getTagMenuItems('@spell:mending', PROSE_ACCEPTS, REFS.searchRefs);
    assert.deepEqual(createMenuNode(item), { type: 'ref', kind: 'spell', id: 'mending' });
  });
});

// ─── UNDO ───

describe('tag editor undo', () => {
  it('joins quick typing, keeps structure apart, and drops redo on an edit', () => {
    let history = createEditorHistory('');
    history = pushEditorStep(history, { value: 'a', caret: 1 }, 'typing', 1000);
    history = pushEditorStep(history, { value: 'ab', caret: 2 }, 'typing', 1500);
    history = pushEditorStep(history, { value: 'abc', caret: 3 }, 'typing', 4000);
    history = pushEditorStep(history, { value: 'abc@', caret: 4 }, 'structure', 4100);
    assert.deepEqual(
      history.steps.map(step => step.value),
      ['', 'ab', 'abc', 'abc@'],
    );
    const undone = moveEditorHistory(moveEditorHistory(history, -1)!, -1)!;
    assert.equal(undone.steps[undone.at].value, 'ab');
    assert.equal(moveEditorHistory(undone, 1)!.at, 2);
    const edited = pushEditorStep(undone, { value: 'abX', caret: 3 }, 'typing', 4200);
    assert.deepEqual(
      edited.steps.map(step => step.value),
      ['', 'ab', 'abX'],
    );
    assert.equal(moveEditorHistory(createEditorHistory('x'), -1), null);
  });
});
