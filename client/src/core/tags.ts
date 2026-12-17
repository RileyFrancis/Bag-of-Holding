// ─── tags.ts ───
// The homebrew tag language: parse, serialize, type-check, search. Ported from
// the root tags.js.
//
// Tags are plain text inside the Markdown descriptions homebrew already saves:
//   /stat{op: add, stat: str, value: 1}     a tag: does something when taken
//   @spell:mending                          a ref: a link to a thing in the app
// A tag is only `/` + a KNOWN tag name + `{`, a ref only `@` + a KNOWN kind + `:`,
// so "and/or" and "@ 5 gp" stay prose. A backslash escapes one (`\/stat{`).
//
// Parsing is total: these strings arrive from other players, so anything
// malformed becomes an `invalid` node holding its raw text, and nothing throws.
import { ABILITIES } from './constants.ts';

export const TAG_MAX_DEPTH = 6; // tags nested inside tags
export const TAG_MAX_NESTING = 12; // tags and lists together, so `[[[[…` is bounded too
export const TAG_MAX_COUNT = 200; // tags per string; later ones stay raw text
export const TAG_MAX_LENGTH = 10000; // chars one tag may span before it is given up on

// ─── TREE SHAPES ───

export type TagNode = { type: 'tag'; name: TagName; fields: Partial<Record<string, TagValue>> };
export type RefNode = { type: 'ref'; kind: string; id: string };
export type InvalidNode = { type: 'invalid'; raw: string; error: string };
export type TextNode = { type: 'text'; text: string };
export type NumberValue = { type: 'number'; value: number };
export type WordValue = { type: 'word'; value: string };
export type ListValue = { type: 'list'; items: TagValue[] };
export type TagValue = NumberValue | WordValue | ListValue | RefNode | TagNode;
export type TagDocChild = TextNode | TagNode | RefNode | InvalidNode;
export type TagDoc = { type: 'doc'; children: TagDocChild[] };
// Anything serializeTagNode() accepts.
export type AnyTagNode = TagDocChild | TagValue;

// ─── THE REGISTRY ───

export type TagName = 'choice' | 'stat' | 'grant' | 'prof';

// Field types: number { min, allowNegative }, enum { values }, stat, ref { kinds },
// effect (any effect tag), option (an effect tag or a grantable or proficiency ref),
// list { of }.
export type TagFieldType =
  | { kind: 'number'; min?: number; allowNegative?: boolean }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'stat' }
  | { kind: 'ref'; kinds: readonly string[] }
  | { kind: 'effect' }
  | { kind: 'option' }
  | { kind: 'list'; of: TagFieldType };

// `onlyFor` limits a field to some kinds of the tag's `what` ref.
export type TagFieldDef = { name: string; type: TagFieldType; isRequired?: boolean; onlyFor?: readonly string[] };

export type TagDef = { label: string; icon: string; isEffect: boolean; description: string; fields: TagFieldDef[] };

// What `/stat` can change. Abilities first, in sheet order.
export const TAG_STAT_TARGETS: readonly { id: string; label: string }[] = [
  ...ABILITIES.map(a => ({ id: a.id, label: a.label })),
  { id: 'ac', label: 'Armor Class' },
  { id: 'speed', label: 'Speed' },
  { id: 'hp-max', label: 'Hit Point Maximum' },
  { id: 'initiative', label: 'Initiative' },
  { id: 'passive-perception', label: 'Passive Perception' },
];

// The ref kinds a `/grant` gives, and the ones a `/prof` makes you proficient in.
// A bare ref of either set inside a `/choice` means that grant.
export const TAG_GRANT_REF_KINDS: readonly string[] = ['spell', 'feat', 'item', 'feature'];
export const TAG_PROF_REF_KINDS: readonly string[] = ['skill', 'save', 'armor', 'weapon', 'tool', 'language'];

// Fields are written in this order, always.
export const TAG_REGISTRY: Record<TagName, TagDef> = {
  choice: {
    label: 'Choice',
    icon: 'choice',
    isEffect: true,
    description: 'The player picks some of the options; each pick takes effect',
    fields: [
      { name: 'count', type: { kind: 'number', min: 1 }, isRequired: true },
      { name: 'options', type: { kind: 'list', of: { kind: 'option' } }, isRequired: true },
    ],
  },
  stat: {
    label: 'Stat',
    icon: 'stat',
    isEffect: true,
    description: 'Adds to, subtracts from, or sets an ability score or other stat',
    fields: [
      { name: 'op', type: { kind: 'enum', values: ['add', 'subtract', 'set'] }, isRequired: true },
      { name: 'stat', type: { kind: 'stat' }, isRequired: true },
      { name: 'value', type: { kind: 'number', allowNegative: true }, isRequired: true },
      { name: 'max', type: { kind: 'number', min: 1 } },
    ],
  },
  grant: {
    label: 'Grant',
    icon: 'grant',
    isEffect: true,
    description: 'Gives the character a spell, feat, item, or feature',
    fields: [
      { name: 'what', type: { kind: 'ref', kinds: TAG_GRANT_REF_KINDS }, isRequired: true },
      { name: 'prepared', type: { kind: 'enum', values: ['always', 'known'] }, onlyFor: ['spell'] },
      { name: 'uses', type: { kind: 'number', min: 1 }, onlyFor: ['spell'] },
      { name: 'count', type: { kind: 'number', min: 1 }, onlyFor: ['item'] },
    ],
  },
  prof: {
    label: 'Proficiency',
    icon: 'prof',
    isEffect: true,
    description: 'Grants proficiency or expertise in a skill, save, armor, weapon, tool, or language',
    fields: [
      { name: 'what', type: { kind: 'ref', kinds: TAG_PROF_REF_KINDS }, isRequired: true },
      { name: 'level', type: { kind: 'enum', values: ['proficient', 'expertise'] }, isRequired: true },
    ],
  },
};

// Every ref kind, in the order the `@` menu groups them. Their entries come
// from the app's registries (see RefEntrySource).
export const TAG_REF_KINDS: readonly { id: string; label: string }[] = [
  { id: 'spell', label: 'Spells' },
  { id: 'feat', label: 'Feats' },
  { id: 'item', label: 'Items' },
  { id: 'class', label: 'Classes' },
  { id: 'subclass', label: 'Subclasses' },
  { id: 'species', label: 'Species' },
  { id: 'background', label: 'Backgrounds' },
  { id: 'feature', label: 'Features' },
  { id: 'ability', label: 'Abilities' },
  { id: 'skill', label: 'Skills' },
  { id: 'save', label: 'Saving Throws' },
  { id: 'armor', label: 'Armor' },
  { id: 'weapon', label: 'Weapons' },
  { id: 'tool', label: 'Tools' },
  { id: 'language', label: 'Languages' },
  { id: 'condition', label: 'Conditions' },
  { id: 'damage-type', label: 'Damage Types' },
];
const TAG_REF_KIND_IDS = new Set(TAG_REF_KINDS.map(k => k.id));

// Sticky scanners. Each use sets `lastIndex` first, so sharing them is safe.
const TAG_START_RE = /\/([a-z][a-z-]*)\{/y;
const REF_START_RE = /@([a-z][a-z-]*):/y;
const FIELD_NAME_RE = /[a-z][A-Za-z0-9-]*/y;
const BARE_TOKEN_RE = /[A-Za-z0-9_.+-]+/y;
const REF_ID_RE = /[A-Za-z0-9_-]+/y;
const WHITESPACE_RE = /\s*/y;
const NUMBER_RE = /^-?\d{1,9}$/; // longer digit runs stay words, so they round-trip
const BARE_WORD_RE = /^[A-Za-z0-9_.+-]+$/;
export const BARE_REF_ID_RE = /^[A-Za-z0-9_-]+$/;

// Thrown inside the parser only; the top level turns it into an `invalid` node.
class TagSyntaxError extends Error {}

// ─── RECOGNISING A TAG OR REF ───

// Whether a name is a known tag, safely for any string (`constructor` is not one).
export function isTagName(name: string): name is TagName {
  return Object.hasOwn(TAG_REGISTRY, name);
}

// Whether a kind is a known ref kind.
export function isRefKind(kind: string): boolean {
  return TAG_REF_KIND_IDS.has(kind);
}

// The `/name{` match at `i` when `name` is a known tag, else null.
function matchTagStart(s: string, i: number): RegExpExecArray | null {
  if (s[i] !== '/') return null;
  TAG_START_RE.lastIndex = i;
  const m = TAG_START_RE.exec(s);
  return m && isTagName(m[1]) ? m : null;
}

// The `@kind:` match at `i` when `kind` is a known ref kind, else null.
function matchRefStart(s: string, i: number): RegExpExecArray | null {
  if (s[i] !== '@') return null;
  REF_START_RE.lastIndex = i;
  const m = REF_START_RE.exec(s);
  return m && TAG_REF_KIND_IDS.has(m[1]) ? m : null;
}

function isTagOrRefStart(s: string, i: number): boolean {
  return !!(matchTagStart(s, i) || matchRefStart(s, i));
}

// Whether a string might hold a tag or ref; a cheap test that lets plain prose
// skip the parser.
export function hasTagSyntax(text: unknown): boolean {
  return /\/[a-z][a-z-]*\{|@[a-z][a-z-]*:/.test(String(text ?? ''));
}

// ─── PARSING ───

type ParseState = { s: string; count: number };
type Depth = { tags: number; nesting: number };
type Parsed<T> = { node: T; end: number };

// Parses a description string into a doc tree. Never throws.
export function parseTagString(raw: unknown): TagDoc {
  const s = String(raw ?? '');
  const p: ParseState = { s, count: 0 };
  const children: TagDocChild[] = [];
  let text = '';
  const flushText = () => {
    if (text) children.push({ type: 'text', text });
    text = '';
  };

  const candidateRe = /[/@\\]/g;
  let i = 0;
  while (i < s.length) {
    candidateRe.lastIndex = i;
    const found = candidateRe.exec(s);
    if (!found) break;
    const j = found.index;
    text += s.slice(i, j);

    // A run of k backslashes before a tag start is floor(k/2) literal ones, and
    // an odd run escapes the start itself.
    if (s[j] === '\\') {
      let end = j;
      while (s[end] === '\\') end++;
      const run = end - j;
      if (!isTagOrRefStart(s, end)) {
        text += s.slice(j, end);
        i = end;
        continue;
      }
      text += '\\'.repeat(run >> 1);
      if (run % 2) {
        text += s[end];
        i = end + 1;
      } else {
        i = end;
      }
      continue;
    }

    if (matchTagStart(s, j)) {
      flushText();
      const { node, end } = parseTopLevelTag(p, j);
      children.push(node);
      i = end;
    } else if (matchRefStart(s, j)) {
      flushText();
      const { node, end } = parseTopLevelRef(p, j);
      children.push(node);
      i = end;
    } else {
      text += s[j];
      i = j + 1;
    }
  }
  text += s.slice(i);
  flushText();
  return { type: 'doc', children };
}

function parseTopLevelTag(p: ParseState, start: number): Parsed<TagNode | InvalidNode> {
  if (p.count >= TAG_MAX_COUNT) {
    p.count++;
    return createInvalidHead(p.s, start, 'Too many tags in one description');
  }
  const countBefore = p.count;
  try {
    return parseTag(p, start, { tags: 1, nesting: 1 });
  } catch (err) {
    if (!(err instanceof TagSyntaxError)) throw err;
    p.count = countBefore + 1; // a broken tag still counts once, so 200 failures stay cheap
    const end = findBrokenTagEnd(p.s, start);
    return { node: { type: 'invalid', raw: p.s.slice(start, end), error: err.message }, end };
  }
}

function parseTopLevelRef(p: ParseState, start: number): Parsed<RefNode | InvalidNode> {
  try {
    return parseRef(p, start);
  } catch (err) {
    if (!(err instanceof TagSyntaxError)) throw err;
    return createInvalidHead(p.s, start, err.message);
  }
}

// An invalid node holding only the `/name{` or `@kind:` head, so the rest of the
// text stays prose.
function createInvalidHead(s: string, start: number, error: string): Parsed<InvalidNode> {
  const head = (matchTagStart(s, start) ?? matchRefStart(s, start))!;
  const end = start + head[0].length;
  return { node: { type: 'invalid', raw: s.slice(start, end), error }, end };
}

// Where a tag that failed to parse ends: just past its balancing `}`, found
// outside quoted strings, within one paragraph and TAG_MAX_LENGTH. Failing
// that, just past its `/name{` head.
function findBrokenTagEnd(s: string, start: number): number {
  const headEnd = start + matchTagStart(s, start)![0].length;
  const limit = Math.min(s.length, start + TAG_MAX_LENGTH);
  let depth = 1;
  let isInString = false;
  for (let i = headEnd; i < limit; i++) {
    const c = s[i];
    if (isInString) {
      if (c === '\\') i++;
      else if (c === '"') isInString = false;
      continue;
    }
    if (c === '"') isInString = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (--depth === 0) return i + 1;
    } else if (c === '\n' && s[i + 1] === '\n') break;
  }
  return headEnd;
}

function skipWhitespace(s: string, i: number): number {
  WHITESPACE_RE.lastIndex = i;
  WHITESPACE_RE.exec(s);
  return WHITESPACE_RE.lastIndex;
}

function expectWithinLimit(p: ParseState, start: number, i: number): void {
  if (i - start > TAG_MAX_LENGTH) throw new TagSyntaxError('Tag is too long');
  if (i >= p.s.length) throw new TagSyntaxError('Tag is missing its closing }');
}

// `/name{ field: value, … }` at `start`.
function parseTag(p: ParseState, start: number, depth: Depth): Parsed<TagNode> {
  if (depth.tags > TAG_MAX_DEPTH || depth.nesting > TAG_MAX_NESTING) {
    throw new TagSyntaxError(`Tags nest at most ${TAG_MAX_DEPTH} deep`);
  }
  if (++p.count > TAG_MAX_COUNT) throw new TagSyntaxError('Too many tags in one description');
  const s = p.s;
  const head = matchTagStart(s, start)!;
  const name = head[1] as TagName;
  const def = TAG_REGISTRY[name];
  const found: Record<string, TagValue> = {};
  let i = skipWhitespace(s, start + head[0].length);
  expectWithinLimit(p, start, i);

  if (s[i] !== '}') {
    for (;;) {
      FIELD_NAME_RE.lastIndex = i;
      const fieldMatch = FIELD_NAME_RE.exec(s);
      if (!fieldMatch) throw new TagSyntaxError(`Expected a field name in /${name}`);
      const fieldName = fieldMatch[0];
      if (!def.fields.some(f => f.name === fieldName)) throw new TagSyntaxError(`/${name} has no field "${fieldName}"`);
      if (Object.hasOwn(found, fieldName)) throw new TagSyntaxError(`/${name} sets "${fieldName}" twice`);

      i = skipWhitespace(s, FIELD_NAME_RE.lastIndex);
      expectWithinLimit(p, start, i);
      if (s[i] !== ':') throw new TagSyntaxError(`Expected ":" after "${fieldName}"`);
      i = skipWhitespace(s, i + 1);
      expectWithinLimit(p, start, i);

      const value = parseValue(p, i, depth, start);
      found[fieldName] = value.node;
      i = skipWhitespace(s, value.end);
      expectWithinLimit(p, start, i);
      if (s[i] === ',') {
        i = skipWhitespace(s, i + 1);
        expectWithinLimit(p, start, i);
        continue;
      }
      if (s[i] === '}') break;
      throw new TagSyntaxError(`Expected "," or "}" in /${name}`);
    }
  }

  // Rebuilt in schema order, so equal tags are equal trees.
  const fields: Record<string, TagValue> = {};
  def.fields.forEach(f => {
    if (Object.hasOwn(found, f.name)) fields[f.name] = found[f.name];
  });
  return { node: { type: 'tag', name, fields }, end: i + 1 };
}

// One field value at `i`. `tagStart` is where the enclosing top-level tag began,
// for the length limit.
function parseValue(p: ParseState, i: number, depth: Depth, tagStart: number): Parsed<TagValue> {
  const s = p.s;
  const c = s[i];
  if (c === '[') return parseList(p, i, depth, tagStart);
  if (c === '/') {
    if (!matchTagStart(s, i)) throw new TagSyntaxError('Unknown tag');
    return parseTag(p, i, { tags: depth.tags + 1, nesting: depth.nesting + 1 });
  }
  if (c === '@') {
    if (!matchRefStart(s, i)) throw new TagSyntaxError('Unknown kind of link');
    return parseRef(p, i);
  }
  if (c === '"') {
    const str = parseQuotedString(p, i, tagStart);
    return { node: { type: 'word', value: str.value }, end: str.end };
  }
  BARE_TOKEN_RE.lastIndex = i;
  const m = BARE_TOKEN_RE.exec(s);
  if (!m) throw new TagSyntaxError('Expected a value');
  const token = m[0];
  const node: TagValue = NUMBER_RE.test(token)
    ? { type: 'number', value: parseInt(token, 10) || 0 }
    : { type: 'word', value: token };
  return { node, end: BARE_TOKEN_RE.lastIndex };
}

function parseList(p: ParseState, start: number, depth: Depth, tagStart: number): Parsed<ListValue> {
  if (depth.nesting + 1 > TAG_MAX_NESTING) throw new TagSyntaxError('Lists nest too deeply');
  const s = p.s;
  const items: TagValue[] = [];
  let i = skipWhitespace(s, start + 1);
  expectWithinLimit(p, tagStart, i);
  if (s[i] === ']') return { node: { type: 'list', items }, end: i + 1 };
  for (;;) {
    const value = parseValue(p, i, { tags: depth.tags, nesting: depth.nesting + 1 }, tagStart);
    items.push(value.node);
    i = skipWhitespace(s, value.end);
    expectWithinLimit(p, tagStart, i);
    if (s[i] === ',') {
      i = skipWhitespace(s, i + 1);
      expectWithinLimit(p, tagStart, i);
      continue;
    }
    if (s[i] === ']') return { node: { type: 'list', items }, end: i + 1 };
    throw new TagSyntaxError('Expected "," or "]" in a list');
  }
}

// `@kind:id` or `@kind:"id"` at `start`.
function parseRef(p: ParseState, start: number): Parsed<RefNode> {
  const s = p.s;
  const head = matchRefStart(s, start)!;
  const kind = head[1];
  const i = start + head[0].length;
  if (s[i] === '"') {
    const str = parseQuotedString(p, i, start);
    if (!str.value) throw new TagSyntaxError('A link needs an id');
    return { node: { type: 'ref', kind, id: str.value }, end: str.end };
  }
  REF_ID_RE.lastIndex = i;
  const m = REF_ID_RE.exec(s);
  if (!m) throw new TagSyntaxError(`@${kind}: needs an id after the colon`);
  return { node: { type: 'ref', kind, id: m[0] }, end: REF_ID_RE.lastIndex };
}

// `"…"` at `start`, with `\"` and `\\` escapes.
function parseQuotedString(p: ParseState, start: number, limitStart: number): { value: string; end: number } {
  const s = p.s;
  let value = '';
  let i = start + 1;
  while (i < s.length && i - limitStart <= TAG_MAX_LENGTH) {
    const c = s[i];
    if (c === '"') return { value, end: i + 1 };
    if (c === '\\' && i + 1 < s.length) {
      value += s[i + 1];
      i += 2;
      continue;
    }
    value += c;
    i++;
  }
  throw new TagSyntaxError('A quoted value is missing its closing "');
}

// ─── SERIALIZING ───

// The canonical string for a doc tree. parseTagString() reads it back to the
// same tree, so the editor can never save something the parser won't read.
export function serializeTagTree(doc: TagDoc | null | undefined): string {
  const children = doc?.children ?? [];
  return children
    .map((node, i) => {
      if (node.type === 'text') {
        const next = children[i + 1];
        return escapeTagText(node.text, !!next && next.type !== 'text');
      }
      return serializeTagNode(node);
    })
    .join('');
}

// One node (tag, ref, value or invalid) as tag syntax.
export function serializeTagNode(node: AnyTagNode | null | undefined): string {
  switch (node?.type) {
    case 'tag':
      return serializeTag(node);
    case 'ref':
      return `@${node.kind}:${BARE_REF_ID_RE.test(node.id) ? node.id : quoteTagString(node.id)}`;
    case 'number':
      return String(node.value);
    case 'word':
      return BARE_WORD_RE.test(node.value) && !NUMBER_RE.test(node.value) ? node.value : quoteTagString(node.value);
    case 'list':
      return `[${node.items.map(serializeTagNode).join(', ')}]`;
    case 'invalid':
      return node.raw;
    case 'text':
      return escapeTagText(node.text, false);
    default:
      return '';
  }
}

function serializeTag(node: TagNode): string {
  const def = isTagName(node.name) ? TAG_REGISTRY[node.name] : null;
  if (!def) return '';
  const fields = node.fields ?? {};
  const parts = def.fields
    .filter(f => Object.hasOwn(fields, f.name))
    .map(f => `${f.name}: ${serializeTagNode(fields[f.name])}`);
  return `/${node.name}{${parts.join(', ')}}`;
}

function quoteTagString(value: string): string {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Prose with every tag or ref start escaped (a run of n backslashes before one
// becomes 2n+1), and a trailing run doubled when a real tag follows.
function escapeTagText(text: string, isFollowedByTag: boolean): string {
  let out = '';
  let i = 0;
  const startRe = /[/@]/g;
  for (;;) {
    startRe.lastIndex = i;
    const found = startRe.exec(text);
    if (!found) break;
    const j = found.index;
    if (!isTagOrRefStart(text, j)) {
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    let runStart = j;
    while (runStart > i && text[runStart - 1] === '\\') runStart--;
    out += text.slice(i, runStart) + '\\'.repeat(2 * (j - runStart) + 1) + text[j];
    i = j + 1;
  }
  let tail = text.slice(i);
  if (isFollowedByTag) {
    const run = tail.length - tail.replace(/\\+$/, '').length;
    tail += '\\'.repeat(run);
  }
  return out + tail;
}

// ─── WALKING A TREE ───

export type TagPath = (string | number)[];

// Every tag, ref and invalid node in a doc, depth first, each with its path from
// the doc (child index, then field names and list indexes).
export function getTagTreeNodes(
  doc: TagDoc | null | undefined,
): { node: TagNode | RefNode | InvalidNode; path: TagPath }[] {
  const out: { node: TagNode | RefNode | InvalidNode; path: TagPath }[] = [];
  const visit = (node: AnyTagNode, path: TagPath) => {
    if (node.type === 'tag' || node.type === 'ref' || node.type === 'invalid') out.push({ node, path });
    if (node.type === 'tag') Object.entries(node.fields).forEach(([k, v]) => v && visit(v, path.concat(k)));
    if (node.type === 'list') node.items.forEach((v, i) => visit(v, path.concat(i)));
  };
  (doc?.children ?? []).forEach((node, i) => visit(node, [i]));
  return out;
}

// ─── TYPE CHECKING ───

// The field definition for a tag's field, or null.
export function getTagFieldDef(tagName: string, fieldName: string): TagFieldDef | null {
  if (!isTagName(tagName)) return null;
  return TAG_REGISTRY[tagName].fields.find(f => f.name === fieldName) ?? null;
}

function isEffectTag(node: AnyTagNode): boolean {
  return node.type === 'tag' && isTagName(node.name) && TAG_REGISTRY[node.name].isEffect;
}

// Whether a value node fits a field type (see TAG_REGISTRY).
export function doesTagValueFitType(
  node: AnyTagNode | null | undefined,
  type: TagFieldType | null | undefined,
): boolean {
  if (!node || !type) return false;
  switch (type.kind) {
    case 'number':
      return (
        node.type === 'number' &&
        (!!type.allowNegative || node.value >= 0) &&
        (type.min === undefined || node.value >= type.min)
      );
    case 'enum':
      return node.type === 'word' && type.values.includes(node.value);
    case 'stat':
      return node.type === 'word' && TAG_STAT_TARGETS.some(t => t.id === node.value);
    case 'ref':
      return node.type === 'ref' && type.kinds.includes(node.kind);
    case 'effect':
      return isEffectTag(node);
    case 'option':
      return (
        isEffectTag(node) ||
        (node.type === 'ref' && (TAG_GRANT_REF_KINDS.includes(node.kind) || TAG_PROF_REF_KINDS.includes(node.kind)))
      );
    case 'list':
      return node.type === 'list' && node.items.every(item => doesTagValueFitType(item, type.of));
    default:
      return false;
  }
}

// Whether a tag's field can take this value. Pass the tag node itself to also
// check `onlyFor` against its `what` ref.
export function canFieldAccept(
  tagName: string,
  fieldName: string,
  node: AnyTagNode | null | undefined,
  tagNode: TagNode | null = null,
): boolean {
  const field = getTagFieldDef(tagName, fieldName);
  if (!field || !doesTagValueFitType(node, field.type)) return false;
  if (field.onlyFor && tagNode) return field.onlyFor.includes(getWhatKind(tagNode) as string);
  return true;
}

function getWhatKind(tagNode: TagNode): string | undefined {
  const what = tagNode.fields?.what;
  return what?.type === 'ref' ? what.kind : undefined;
}

// The tag names whose tags fit a field type, for the `/` menu in a slot.
// `null` (prose) accepts every tag.
export function getTagNamesAcceptedBy(type: TagFieldType | null): TagName[] {
  const accepting = type?.kind === 'list' ? type.of : type;
  return (Object.keys(TAG_REGISTRY) as TagName[]).filter(
    name => !accepting || doesTagValueFitType({ type: 'tag', name, fields: {} }, accepting),
  );
}

// The ref kinds that fit a field type, for the `@` menu in a slot. `null`
// (prose) accepts every kind.
export function getRefKindsAcceptedBy(type: TagFieldType | null): string[] {
  const accepting = type?.kind === 'list' ? type.of : type;
  return TAG_REF_KINDS.map(k => k.id).filter(
    kind => !accepting || doesTagValueFitType({ type: 'ref', kind, id: '' }, accepting),
  );
}

export type TagProblem = { path: TagPath; message: string };

// What is wrong with a tag and everything nested in it, with paths relative to
// the tag. Empty when sound.
export function getTagProblems(tagNode: TagNode | null | undefined, path: TagPath = []): TagProblem[] {
  if (!tagNode || !isTagName(tagNode.name)) return [{ path, message: 'Unknown tag' }];
  const def = TAG_REGISTRY[tagNode.name];
  const problems: TagProblem[] = [];
  const whatKind = getWhatKind(tagNode);

  def.fields.forEach(field => {
    const value = tagNode.fields[field.name];
    const at = path.concat(field.name);
    if (value === undefined) {
      if (field.isRequired) problems.push({ path: at, message: `/${tagNode.name} needs a ${field.name}` });
      return;
    }
    if (field.onlyFor && !field.onlyFor.includes(whatKind as string)) {
      problems.push({
        path: at,
        message: `"${field.name}" only applies when granting a ${field.onlyFor.join(' or ')}`,
      });
    }
    collectValueProblems(value, field.type, at, problems);
  });

  // A choice that asks for more picks than it offers can never be completed.
  if (tagNode.name === 'choice') {
    const countNode = tagNode.fields.count;
    const optionsNode = tagNode.fields.options;
    const count = countNode && 'value' in countNode ? countNode.value : undefined;
    const options = optionsNode?.type === 'list' ? optionsNode.items : undefined;
    if (options && !options.length)
      problems.push({ path: path.concat('options'), message: 'This choice offers no options' });
    else if (options && (count as number) > options.length) {
      problems.push({ path: path.concat('count'), message: `Asks for ${count} picks but offers ${options.length}` });
    }
  }
  return problems;
}

function collectValueProblems(value: TagValue, type: TagFieldType, at: TagPath, problems: TagProblem[]): void {
  if (type.kind === 'list') {
    if (value.type !== 'list') {
      problems.push({ path: at, message: 'Expected a list' });
      return;
    }
    value.items.forEach((item, i) => collectValueProblems(item, type.of, at.concat(i), problems));
    return;
  }
  if (!doesTagValueFitType(value, type)) {
    problems.push({ path: at, message: `That doesn't fit here (${describeTagType(type)})` });
    return;
  }
  if (value.type === 'tag') problems.push(...getTagProblems(value, at));
}

function describeTagType(type: TagFieldType): string {
  switch (type.kind) {
    case 'number':
      return type.allowNegative ? 'a whole number' : `a whole number of ${type.min ?? 0} or more`;
    case 'enum':
      return `one of ${type.values.join(', ')}`;
    case 'stat':
      return 'a stat';
    case 'ref':
      return `a link to a ${type.kinds.join(', ')}`;
    case 'effect':
      return 'a tag that does something';
    case 'option':
      return 'a tag, or a link to something to grant';
    default:
      return 'a value';
  }
}

// ─── SEARCH ───

export type RefEntry = { id: string; name: string; detail?: string; isHomebrew?: boolean };
export type RankedEntry<T> = T & { score: number; matchIndex: number };

// The `/` menu's matches for `query`, limited to tags that fit `type` (null in prose).
export function searchTags(query: unknown, type: TagFieldType | null = null) {
  const entries = getTagNamesAcceptedBy(type).map(name => ({
    name,
    label: TAG_REGISTRY[name].label,
    description: TAG_REGISTRY[name].description,
    icon: TAG_REGISTRY[name].icon,
    searchName: name as string,
  }));
  return rankEntriesByName(
    entries,
    String(query ?? '')
      .trim()
      .toLowerCase(),
  );
}

// Prefix matches first, then word-start, then substring; ties by name. Each
// result gains `score` and `matchIndex`. `q` is already lower-cased.
export function rankEntriesByName<T extends { searchName: string }>(entries: T[], q: string): RankedEntry<T>[] {
  if (!q) return entries.map(e => ({ ...e, score: 0, matchIndex: -1 }));
  const out: RankedEntry<T>[] = [];
  entries.forEach(e => {
    const at = e.searchName.indexOf(q);
    if (at === -1) return;
    if (at === 0) {
      out.push({ ...e, score: 0, matchIndex: 0 });
      return;
    }
    const wordAt = findWordStartMatch(e.searchName, q);
    out.push(wordAt !== -1 ? { ...e, score: 1, matchIndex: wordAt } : { ...e, score: 2, matchIndex: at });
  });
  return out.sort((a, b) => a.score - b.score || a.searchName.localeCompare(b.searchName));
}

// Where `q` first starts a word in `name` (after a space, hyphen or other
// non-letter), or -1.
function findWordStartMatch(name: string, q: string): number {
  for (let at = name.indexOf(q, 1); at !== -1; at = name.indexOf(q, at + 1)) {
    if (/[^a-z0-9]/.test(name[at - 1])) return at;
  }
  return -1;
}
