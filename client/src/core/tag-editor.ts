// ─── tag-editor.ts ───
// The homebrew tag editor without its UI: prose and tags in one text box. Ported
// from the root tag-editor.js, tag-editor-chips.js and tag-menu.js.
//   - The document is the parsed tag tree and the saved value is always
//     serializeTagTree() of it, so the editor can't save what the parser won't read.
//   - The box shows plain text where each tag, ref or broken tag is a ‹label›. Spans
//     say which characters are labels; the box's text alone never does, so ‹ and ›
//     typed as prose stay prose.
//   - A label is atomic: the first Backspace beside one selects it, the next deletes
//     it, and an edit reaching into one takes all of it.
// Documents and nodes are replaced, never edited in place: an untouched node keeps
// its identity, which is how the UI follows the one that is open.
import type { RefSearchGroup } from './refs.ts';
import { getTagChip, getTagChipText, type RefNameLookup } from './tag-chips.ts';
import {
  BARE_REF_ID_RE,
  getRefKindsAcceptedBy,
  getTagNamesAcceptedBy,
  hasTagSyntax,
  parseTagString,
  searchTags,
  serializeTagTree,
  TAG_REF_KINDS,
  TAG_REGISTRY,
  type InvalidNode,
  type RefNode,
  type TagDoc,
  type TagDocChild,
  type TagFieldType,
  type TagName,
  type TagNode,
  type TagPath,
  type TagValue,
} from './tags.ts';

const LABEL_OPEN = '‹';
const LABEL_CLOSE = '›';
const LABEL_MAX = 48; // characters of a label shown in the box
const MENU_REFS_PER_GROUP = 5;
const HISTORY_LIMIT = 200; // undo steps kept
const TYPING_COALESCE_MS = 1000; // keystrokes closer than this are one undo step
const REF_ID_CHAR_RE = /^[A-Za-z0-9_-]/; // prose that would run on into an unquoted id

export type ChipNode = TagNode | RefNode | InvalidNode;

// ─── THE TEXT BOX ───

// Where a chip's label sits in the box; `index` is its place in the document's children.
export type ChipSpan = { index: number; start: number; end: number };
export type EditorDisplay = { text: string; spans: ChipSpan[] };
export type EditorSelection = { start: number; end: number };

function getChipLabel(node: ChipNode, lookUpRefName: RefNameLookup): string {
  let text = getTagChipText(getTagChip(node, lookUpRefName)).replace(/\s+/g, ' ');
  if (node.type === 'tag' && node.name === 'choice') {
    const options = node.fields.options?.type === 'list' ? node.fields.options.items.length : 0;
    const count = node.fields.count?.type === 'number' ? node.fields.count.value : '?';
    text = `Choose ${count} of ${options}`;
  }
  if (text.length > LABEL_MAX) text = text.slice(0, LABEL_MAX - 1) + '…';
  return LABEL_OPEN + text + LABEL_CLOSE;
}

// What the box shows for a document, and where its chips' labels are.
export function getEditorDisplay(doc: TagDoc, lookUpRefName: RefNameLookup): EditorDisplay {
  let text = '';
  const spans: ChipSpan[] = [];
  doc.children.forEach((node, index) => {
    if (node.type === 'text') {
      text += node.text;
      return;
    }
    const label = getChipLabel(node, lookUpRefName);
    spans.push({ index, start: text.length, end: text.length + label.length });
    text += label;
  });
  return { text, spans };
}

// How a chip is drawn in the box: a link, a link to nothing enabled, a working tag, a
// tag with problems, or tag syntax the parser couldn't read.
export type ChipLook = 'ref' | 'missing-ref' | 'effect' | 'problem' | 'invalid';

// One stretch of the box's text. A chip's `open` and `close` are its label's brackets,
// drawn as padding, and `name` the words between them.
export type EditorRun =
  | { type: 'text'; text: string }
  | { type: 'chip'; index: number; look: ChipLook; open: string; name: string; close: string };

function getChipLook(node: ChipNode, lookUpRefName: RefNameLookup): ChipLook {
  const chip = getTagChip(node, lookUpRefName);
  if (chip.kind === 'ref') return chip.isMissing ? 'missing-ref' : 'ref';
  if (chip.kind === 'invalid') return 'invalid';
  return chip.hasProblems ? 'problem' : 'effect';
}

// The box's text cut into prose and chips, for drawing; the runs' text joined is
// exactly `display.text`, so every character stays where the box counts it.
export function getEditorRuns(doc: TagDoc, display: EditorDisplay, lookUpRefName: RefNameLookup): EditorRun[] {
  const runs: EditorRun[] = [];
  let at = 0;
  display.spans.forEach(span => {
    if (span.start > at) runs.push({ type: 'text', text: display.text.slice(at, span.start) });
    const node = doc.children[span.index] as ChipNode;
    runs.push({
      type: 'chip',
      index: span.index,
      look: getChipLook(node, lookUpRefName),
      open: display.text[span.start],
      name: display.text.slice(span.start + 1, span.end - 1),
      close: display.text[span.end - 1],
    });
    at = span.end;
  });
  if (at < display.text.length) runs.push({ type: 'text', text: display.text.slice(at) });
  return runs;
}

// The chip whose label a collapsed caret stands inside, or null.
export function getSpanAtCaret(display: EditorDisplay, caret: number): ChipSpan | null {
  return display.spans.find(span => caret > span.start && caret < span.end) ?? null;
}

// Where the caret goes after it moved into a chip's label: over it when an arrow key
// stepped in from one side (`from` is the caret before), else just after it.
export function getCaretOutsideSpan(span: ChipSpan, from: number): number {
  return from === span.end ? span.start : span.end;
}

// The part of a document a selection covers, with any chip it touches whole: what
// copying it should carry.
export function getSelectedDoc(doc: TagDoc, display: EditorDisplay, { start, end }: EditorSelection): TagDoc {
  const spans = new Map(display.spans.map(span => [span.index, span]));
  let at = 0;
  const children = doc.children.flatMap((node, index): TagDocChild[] => {
    const from = at;
    at = node.type === 'text' ? from + node.text.length : spans.get(index)!.end;
    if (at <= start || from >= end) return [];
    return node.type === 'text'
      ? [{ type: 'text', text: node.text.slice(Math.max(0, start - from), end - from) }]
      : [node];
  });
  return { type: 'doc', children };
}

// Joins neighbouring text and drops empty runs, as the parser would give them back.
function mergeText(children: TagDocChild[]): TagDoc {
  const merged: TagDocChild[] = [];
  children.forEach(node => {
    const last = merged.at(-1);
    if (node.type !== 'text') merged.push(node);
    else if (node.text && last?.type === 'text') merged[merged.length - 1] = { ...last, text: last.text + node.text };
    else if (node.text) merged.push(node);
  });
  return { type: 'doc', children: merged };
}

// The document with the box's characters `start` to `end` replaced by `inserted`. No
// label may be cut by the range; callers widen it first.
function replaceRange(
  doc: TagDoc,
  display: EditorDisplay,
  start: number,
  end: number,
  inserted: TagDocChild[],
): TagDoc {
  const before: TagDocChild[] = [];
  const after: TagDocChild[] = [];
  const spans = new Map(display.spans.map(span => [span.index, span]));
  let at = 0;
  doc.children.forEach((node, index) => {
    if (node.type === 'text') {
      const textEnd = at + node.text.length;
      before.push({ type: 'text', text: node.text.slice(0, Math.max(0, start - at)) });
      after.push({ type: 'text', text: node.text.slice(Math.max(0, end - at)) });
      at = textEnd;
      return;
    }
    const span = spans.get(index)!;
    if (span.end <= start) before.push(node);
    else if (span.start >= end) after.push(node);
    at = span.end;
  });
  return mergeText([...before, ...inserted, ...after]);
}

type TextChange = { start: number; end: number; inserted: string };

// The one stretch of `from` that changed to give `to`. Where repeated characters leave
// it open, it is placed at the old selection, which is where the edit was made.
function findTextChange(from: string, to: string, selectionStart: number): TextChange {
  const shorter = Math.min(from.length, to.length);
  let prefix = 0;
  while (prefix < shorter && from[prefix] === to[prefix]) prefix++;
  let suffix = 0;
  while (suffix < shorter - prefix && from.at(-1 - suffix) === to.at(-1 - suffix)) suffix++;

  // Slides the change left while the characters it passes are the same either way.
  while (prefix > selectionStart && from[prefix - 1] === from[from.length - suffix - 1]) {
    if (to[prefix - 1] !== to[to.length - suffix - 1]) break;
    prefix--;
    suffix++;
  }
  return { start: prefix, end: from.length - suffix, inserted: to.slice(prefix, to.length - suffix) };
}

export type EditorChange = {
  doc: TagDoc;
  selection: EditorSelection;
  // Where a just-typed `/` or `@` that opens the menu stands, or null.
  trigger: number | null;
};

// Whether a character put at `at` starts a word, so "and/or" and "me@home" stay prose.
function isWordStart(display: EditorDisplay, at: number): boolean {
  return at === 0 || /\s/.test(display.text[at - 1]) || display.spans.some(span => span.end === at);
}

// What the box's new text does to the document. `selection` is the box's before the
// edit. Pasted tag syntax comes in as tags; typed syntax stays prose.
export function applyEditorText(
  doc: TagDoc,
  display: EditorDisplay,
  nextText: string,
  selection: EditorSelection,
  lookUpRefName: RefNameLookup,
): EditorChange {
  const change = findTextChange(display.text, nextText, selection.start);
  let { start, end } = change;
  const inserted = change.inserted.replace(/\r\n?/g, '\n');

  // A lone Backspace or Delete at a label's edge selects it, so it takes two to lose one.
  const isLoneDelete = !inserted && end - start === 1 && selection.start === selection.end;
  const nibbled = display.spans.find(span => start < span.end && end > span.start);
  if (isLoneDelete && nibbled) return { doc, selection: { start: nibbled.start, end: nibbled.end }, trigger: null };

  if (start === end) {
    // Typed inside a label: it goes after it.
    const inside = getSpanAtCaret(display, start);
    if (inside) start = end = inside.end;
  } else {
    display.spans.forEach(span => {
      if (start < span.end && end > span.start) {
        start = Math.min(start, span.start);
        end = Math.max(end, span.end);
      }
    });
  }

  const isPastedSyntax = inserted.length > 1 && hasTagSyntax(inserted);
  const nodes: TagDocChild[] = isPastedSyntax ? parseTagString(inserted).children : [{ type: 'text', text: inserted }];
  const caret = start + getEditorDisplay({ type: 'doc', children: nodes }, lookUpRefName).text.length;
  const isTrigger = (inserted === '/' || inserted === '@') && isWordStart(display, start);
  return {
    doc: replaceRange(doc, display, start, end, nodes),
    selection: { start: caret, end: caret },
    trigger: isTrigger ? start : null,
  };
}

// The text typed since a trigger, its `/` or `@` included, or null once the caret has
// left it and the menu should close.
export function getTriggerQuery(display: EditorDisplay, trigger: number, caret: number): string | null {
  const char = display.text[trigger];
  if (caret <= trigger || (char !== '/' && char !== '@')) return null;
  if (display.spans.some(span => span.start >= trigger && span.start < caret)) return null;
  const query = display.text.slice(trigger, caret);
  return query.includes('\n') ? null : query;
}

// The document with a picked tag or ref in place of `range` (the `/query` it came from,
// or the caret); `index` is the new node's place in the children. A label the range
// touches isn't cut: the node goes after it.
export function insertEditorNode(
  doc: TagDoc,
  display: EditorDisplay,
  range: EditorSelection,
  node: TagNode | RefNode,
  lookUpRefName: RefNameLookup,
): { doc: TagDoc; index: number; caret: number } {
  const startSpan = getSpanAtCaret(display, range.start);
  const endSpan = getSpanAtCaret(display, range.end);
  const start = startSpan ? startSpan.end : range.start;
  const end = Math.max(start, endSpan ? endSpan.end : range.end);
  const next = replaceRange(doc, display, start, end, [node]);
  const index = next.children.indexOf(node);
  const span = getEditorDisplay(next, lookUpRefName).spans.find(s => s.index === index)!;
  return { doc: next, index, caret: span.end };
}

// The document with one chip replaced, or removed when `node` is null.
export function replaceEditorChip(doc: TagDoc, index: number, node: ChipNode | null): TagDoc {
  const children = [...doc.children];
  if (node) children[index] = node;
  else children.splice(index, 1);
  return mergeText(children);
}

// ─── A TAG'S FIELDS ───

// The tag with the value at `path` (field names and list places from the tag itself)
// set, or removed when undefined. A place just past a list's end adds to it. Changing
// `what` drops the fields that only go with another kind (a spell's `prepared` once
// the tag grants an item).
export function setTagValueAt(tag: TagNode, path: TagPath, value: TagValue | undefined): TagNode {
  const [name, ...rest] = path as [string, ...TagPath];
  const nextValue = rest.length ? setNestedValue(tag.fields[name], rest, value) : value;
  const fields = { ...tag.fields };
  if (nextValue === undefined) delete fields[name];
  else fields[name] = nextValue;

  const what = fields.what;
  const whatKind = what?.type === 'ref' ? what.kind : '';
  TAG_REGISTRY[tag.name].fields.forEach(field => {
    if (name === 'what' && field.onlyFor && !field.onlyFor.includes(whatKind)) delete fields[field.name];
  });
  return { ...tag, fields };
}

function setNestedValue(current: TagValue | undefined, path: TagPath, value: TagValue | undefined): TagValue {
  if (current?.type === 'tag') return setTagValueAt(current, path, value);
  const items = current?.type === 'list' ? [...current.items] : [];
  const [place, ...rest] = path as [number, ...TagPath];
  const nextItem = rest.length ? setNestedValue(items[place], rest, value) : value;
  if (nextItem === undefined) items.splice(place, 1);
  else items[place] = nextItem;
  return { type: 'list', items };
}

// A new tag with sensible defaults, so it does something as soon as it lands; refs and
// the stat it changes are left for the author to fill.
export function createDefaultTagNode(name: TagName): TagNode {
  const defaults: Record<TagName, TagNode['fields']> = {
    choice: { count: { type: 'number', value: 1 }, options: { type: 'list', items: [] } },
    stat: { op: { type: 'word', value: 'add' }, value: { type: 'number', value: 1 } },
    grant: {},
    prof: { level: { type: 'word', value: 'proficient' } },
  };
  return { type: 'tag', name, fields: defaults[name] };
}

// ─── THE MENU ───

// What fits where a pick is going. `tagType` is the field's type: null in prose takes
// every tag, false takes none.
export type MenuAccepts = { tagType: TagFieldType | null | false; refKinds: string[] };

export type MenuItem = {
  group: string;
  label: string;
  detail: string;
  isHomebrew: boolean;
  // Where the query matched in the label, for the highlight; -1 for no match to show.
  matchIndex: number;
  matchLength: number;
  pick: { type: 'tag'; name: TagName } | { type: 'ref'; kind: string; id: string };
};

export type RefSearch = (query: unknown, options?: { kinds?: string[] | null; perGroup?: number }) => RefSearchGroup[];

// What prose takes: any tag, any link.
export const PROSE_ACCEPTS: MenuAccepts = { tagType: null, refKinds: TAG_REF_KINDS.map(kind => kind.id) };

// What a tag's field takes.
export function getFieldAccepts(type: TagFieldType): MenuAccepts {
  return { tagType: getTagNamesAcceptedBy(type).length ? type : false, refKinds: getRefKindsAcceptedBy(type) };
}

// The menu's entries for a query. A leading `/` narrows it to tags, `@` to links, and
// "@spell:mend" to one kind of link.
export function getTagMenuItems(rawQuery: string, accepts: MenuAccepts, searchRefs: RefSearch): MenuItem[] {
  const isTagsOnly = rawQuery.startsWith('/');
  const isRefsOnly = rawQuery.startsWith('@');
  const query = isTagsOnly || isRefsOnly ? rawQuery.slice(1) : rawQuery;
  const q = query.trim().toLowerCase();

  const items: MenuItem[] = [];
  if (!isRefsOnly && accepts.tagType !== false) {
    searchTags(q, accepts.tagType).forEach(tag =>
      items.push({
        group: 'Tags',
        label: `/${tag.name}`,
        detail: tag.description,
        isHomebrew: false,
        matchIndex: tag.matchIndex >= 0 ? tag.matchIndex + 1 : -1, // past the `/`
        matchLength: q.length,
        pick: { type: 'tag', name: tag.name },
      }),
    );
  }
  if (!isTagsOnly && accepts.refKinds.length) {
    // "spell:mend" narrows the kind; the highlight is for the part after the colon.
    const shown = query.includes(':') ? query.slice(query.indexOf(':') + 1).trim() : q;
    searchRefs(query, { kinds: accepts.refKinds, perGroup: MENU_REFS_PER_GROUP }).forEach(group =>
      group.entries.forEach(entry =>
        items.push({
          group: group.label,
          label: entry.name,
          detail: entry.detail ?? '',
          isHomebrew: !!entry.isHomebrew,
          matchIndex: entry.matchIndex,
          matchLength: shown.length,
          pick: { type: 'ref', kind: entry.kind, id: entry.id },
        }),
      ),
    );
  }
  return items;
}

// The node a menu entry puts in.
export function createMenuNode(item: MenuItem): TagNode | RefNode {
  return item.pick.type === 'tag' ? createDefaultTagNode(item.pick.name) : { ...item.pick };
}

// ─── UNDO ───
// The box's own undo doesn't survive text set from code, so the editor keeps its own.

export type EditorStep = { value: string; caret: number };
// 'typing' and 'field' edits made in quick succession are one step; 'structure' never joins.
export type EditKind = 'typing' | 'field' | 'structure';
// `lastKind` and `lastAt` are the latest edit's, which the next may join.
export type EditorHistory = { steps: EditorStep[]; at: number; lastKind: EditKind | null; lastAt: number };

// A history holding only the value the editor opened on.
export function createEditorHistory(value: string): EditorHistory {
  return { steps: [{ value, caret: value.length }], at: 0, lastKind: null, lastAt: 0 };
}

// The history after an edit; whatever redo could have brought back is dropped.
export function pushEditorStep(history: EditorHistory, step: EditorStep, kind: EditKind, now: number): EditorHistory {
  const isCoalesced =
    kind === history.lastKind && kind !== 'structure' && now - history.lastAt < TYPING_COALESCE_MS && history.at > 0;
  const kept = history.steps.slice(0, isCoalesced ? history.at : history.at + 1);
  const steps = [...kept, step].slice(-HISTORY_LIMIT);
  return { steps, at: steps.length - 1, lastKind: kind, lastAt: now };
}

// The history moved by `by` steps (-1 undo, 1 redo), or null at either end.
export function moveEditorHistory(history: EditorHistory, by: -1 | 1): EditorHistory | null {
  const at = history.at + by;
  if (at < 0 || at >= history.steps.length) return null;
  return { ...history, at, lastKind: null };
}

// The saved value of a document. A link's id is quoted when prose runs straight on
// from it, or the parser would read "@spell:mending" and "s" as one longer id.
export function getEditorValue(doc: TagDoc): string {
  const children = doc.children.map((node, index): TagDocChild => {
    const next = doc.children[index + 1];
    const isRunOn = node.type === 'ref' && next?.type === 'text' && REF_ID_CHAR_RE.test(next.text);
    if (!isRunOn || !BARE_REF_ID_RE.test(node.id)) return node;
    // An invalid node is saved as its raw text, so it carries the quoted form through.
    return { type: 'invalid', raw: `@${node.kind}:"${node.id}"`, error: '' };
  });
  return serializeTagTree({ type: 'doc', children });
}
