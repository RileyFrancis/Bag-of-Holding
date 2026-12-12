// =============================================================================
// TAGS — the homebrew tag language: parse, serialize, type-check, look up refs
// =============================================================================
'use strict';

// Tags are plain text inside the Markdown description strings homebrew already
// saves, so a description and its mechanics can't drift apart and they sync as
// one string. Two shapes:
//   /stat{op: add, stat: str, value: 1}     a tag: does something when taken
//   @spell:mending                          a ref: a link to a thing in the app
// A tag is only `/` + a KNOWN tag name + `{`, a ref only `@` + a KNOWN kind + `:`,
// so "and/or" and "@ 5 gp" stay prose. A backslash escapes one (`\/stat{`).
//
// Parsing is total: these strings arrive from other players, so anything
// malformed becomes an `invalid` node holding its raw text, and nothing throws.
// Everything here is pure and DOM-free except the ref lookups, which read the
// app's registries at call time; tools/test-tags.js runs the rest under Node.
//
// Tree shapes:
//   doc     { type: 'doc', children: [text | tag | ref | invalid] }
//   text    { type: 'text', text }               escapes already removed
//   tag     { type: 'tag', name, fields: { [field]: value } }   schema order
//   ref     { type: 'ref', kind, id }            ids, never names
//   invalid { type: 'invalid', raw, error }      serializes back to `raw`
//   value   number { value } | word { value } | list { items } | ref | tag

const TAG_MAX_DEPTH = 6; // tags nested inside tags
const TAG_MAX_NESTING = 12; // tags and lists together, so `[[[[…` is bounded too
const TAG_MAX_COUNT = 200; // tags per string; later ones stay raw text
const TAG_MAX_LENGTH = 10000; // chars one tag may span before it is given up on

// What `/stat` can change. Abilities first, in sheet order.
const TAG_STAT_TARGETS = [
  ...ABILITIES.map(a => ({ id: a.id, label: a.label })),
  { id: 'ac', label: 'Armor Class' },
  { id: 'speed', label: 'Speed' },
  { id: 'hp-max', label: 'Hit Point Maximum' },
  { id: 'initiative', label: 'Initiative' },
  { id: 'passive-perception', label: 'Passive Perception' },
];

// The ref kinds a `/grant` gives, and the ones a `/prof` makes you proficient in.
// A bare ref of either set inside a `/choice` means that grant.
const TAG_GRANT_REF_KINDS = ['spell', 'feat', 'item', 'feature'];
const TAG_PROF_REF_KINDS = ['skill', 'save', 'armor', 'weapon', 'tool', 'language'];

// Field types: number { min, allowNegative }, enum { values }, stat,
// ref { kinds }, effect (any effect tag), option (an effect tag or a grantable
// or proficiency ref), list { of }. `onlyFor` limits a field to some kinds of
// the tag's `what` ref. Fields are written in this order, always.
const TAG_REGISTRY = {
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

const TAG_ARMOR_REFS = [
  { id: 'light', name: 'Light Armor' },
  { id: 'medium', name: 'Medium Armor' },
  { id: 'heavy', name: 'Heavy Armor' },
  { id: 'shields', name: 'Shields' },
];
const TAG_WEAPON_REFS = [
  { id: 'simple', name: 'Simple Weapons' },
  { id: 'martial', name: 'Martial Weapons' },
];
const TAG_TOOL_NAMES = [
  "Alchemist's Supplies",
  "Brewer's Supplies",
  "Calligrapher's Supplies",
  "Carpenter's Tools",
  "Cartographer's Tools",
  "Cobbler's Tools",
  "Cook's Utensils",
  "Glassblower's Tools",
  "Jeweler's Tools",
  "Leatherworker's Tools",
  "Mason's Tools",
  "Painter's Supplies",
  "Potter's Tools",
  "Smith's Tools",
  "Tinker's Tools",
  "Weaver's Tools",
  "Woodcarver's Tools",
  'Disguise Kit',
  'Forgery Kit',
  'Gaming Set',
  'Herbalism Kit',
  'Musical Instrument',
  "Navigator's Tools",
  "Poisoner's Kit",
  "Thieves' Tools",
];
const TAG_LANGUAGE_NAMES = [
  'Common',
  'Common Sign Language',
  'Draconic',
  'Dwarvish',
  'Elvish',
  'Giant',
  'Gnomish',
  'Goblin',
  'Halfling',
  'Orc',
  'Abyssal',
  'Celestial',
  'Deep Speech',
  'Druidic',
  'Infernal',
  'Primordial',
  'Sylvan',
  "Thieves' Cant",
  'Undercommon',
];
const TAG_DAMAGE_TYPE_NAMES = [
  'Acid',
  'Bludgeoning',
  'Cold',
  'Fire',
  'Force',
  'Lightning',
  'Necrotic',
  'Piercing',
  'Poison',
  'Psychic',
  'Radiant',
  'Slashing',
  'Thunder',
];

// Every ref kind, in the order the `@` menu groups them. `getEntries()` reads
// the registries at call time and returns [{ id, name, detail?, isHomebrew? }].
const TAG_REF_KINDS = [
  { id: 'spell', label: 'Spells', getEntries: () => _getSpellRefEntries() },
  {
    id: 'feat',
    label: 'Feats',
    getEntries: () =>
      getAllFeats().map(f => ({
        id: f.id,
        name: f.name,
        detail: getFeatCategoryLabel(f.category),
        isHomebrew: !!f.homebrew,
      })),
  },
  { id: 'item', label: 'Items', getEntries: () => _getItemRefEntries() },
  {
    id: 'class',
    label: 'Classes',
    getEntries: () => getAllClasses().map(c => ({ id: c.id, name: c.name, isHomebrew: !!c.homebrew })),
  },
  { id: 'subclass', label: 'Subclasses', getEntries: () => _getSubclassRefEntries() },
  {
    id: 'species',
    label: 'Species',
    getEntries: () => getAllSpecies().map(s => ({ id: s.id, name: s.name, isHomebrew: !!s.homebrew })),
  },
  {
    id: 'background',
    label: 'Backgrounds',
    getEntries: () => getUsableHomebrewOfKind('background').map(b => ({ id: b.id, name: b.name, isHomebrew: true })),
  },
  { id: 'feature', label: 'Features', getEntries: () => _getFeatureRefEntries() },
  { id: 'ability', label: 'Abilities', getEntries: () => ABILITIES.map(a => ({ id: a.id, name: a.label })) },
  { id: 'skill', label: 'Skills', getEntries: () => SKILLS.map(s => ({ id: s.id, name: s.label })) },
  {
    id: 'save',
    label: 'Saving Throws',
    getEntries: () => ABILITIES.map(a => ({ id: a.id, name: `${a.label} Saves` })),
  },
  { id: 'armor', label: 'Armor', getEntries: () => TAG_ARMOR_REFS },
  { id: 'weapon', label: 'Weapons', getEntries: () => TAG_WEAPON_REFS },
  { id: 'tool', label: 'Tools', getEntries: () => _getNamedRefEntries(TAG_TOOL_NAMES) },
  { id: 'language', label: 'Languages', getEntries: () => _getNamedRefEntries(TAG_LANGUAGE_NAMES) },
  {
    id: 'condition',
    label: 'Conditions',
    getEntries: () => getPickableStatuses().map(s => ({ id: s.id, name: s.name })),
  },
  { id: 'damage-type', label: 'Damage Types', getEntries: () => _getNamedRefEntries(TAG_DAMAGE_TYPE_NAMES) },
];
const TAG_REF_KIND_IDS = new Set(TAG_REF_KINDS.map(k => k.id));

// Sticky scanners. Each use sets `lastIndex` first, so sharing them is safe.
const _TAG_START_RE = /\/([a-z][a-z-]*)\{/y;
const _REF_START_RE = /@([a-z][a-z-]*):/y;
const _FIELD_NAME_RE = /[a-z][A-Za-z0-9-]*/y;
const _BARE_TOKEN_RE = /[A-Za-z0-9_.+-]+/y;
const _REF_ID_RE = /[A-Za-z0-9_-]+/y;
const _WHITESPACE_RE = /\s*/y;
const _NUMBER_RE = /^-?\d{1,9}$/; // longer digit runs stay words, so they round-trip
const _BARE_WORD_RE = /^[A-Za-z0-9_.+-]+$/;
const _BARE_REF_ID_RE = /^[A-Za-z0-9_-]+$/;

// Thrown inside the parser only; the top level turns it into an `invalid` node.
class TagSyntaxError extends Error {}

// ─── RECOGNISING A TAG OR REF ───

const _hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// The `/name{` match at `i` when `name` is a known tag, else null.
function _matchTagStart(s, i) {
  if (s[i] !== '/') return null;
  _TAG_START_RE.lastIndex = i;
  const m = _TAG_START_RE.exec(s);
  return m && _hasOwn(TAG_REGISTRY, m[1]) ? m : null;
}

// The `@kind:` match at `i` when `kind` is a known ref kind, else null.
function _matchRefStart(s, i) {
  if (s[i] !== '@') return null;
  _REF_START_RE.lastIndex = i;
  const m = _REF_START_RE.exec(s);
  return m && TAG_REF_KIND_IDS.has(m[1]) ? m : null;
}

function _isTagOrRefStart(s, i) {
  return !!(_matchTagStart(s, i) || _matchRefStart(s, i));
}

// Whether a string might hold a tag or ref; a cheap test that lets the plain
// prose nearly every description is skip the parser.
function hasTagSyntax(text) {
  return /\/[a-z][a-z-]*\{|@[a-z][a-z-]*:/.test(String(text ?? ''));
}

// ─── PARSING ───

// Parses a description string into a doc tree. Never throws.
function parseTagString(raw) {
  const s = String(raw ?? '');
  const p = { s, count: 0 };
  const children = [];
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
      if (!_isTagOrRefStart(s, end)) {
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

    if (_matchTagStart(s, j)) {
      flushText();
      const { node, end } = _parseTopLevelTag(p, j);
      children.push(node);
      i = end;
    } else if (_matchRefStart(s, j)) {
      flushText();
      const { node, end } = _parseTopLevelRef(p, j);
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

function _parseTopLevelTag(p, start) {
  if (p.count >= TAG_MAX_COUNT) {
    p.count++;
    return _createInvalidHead(p.s, start, 'Too many tags in one description');
  }
  const countBefore = p.count;
  try {
    return _parseTag(p, start, { tags: 1, nesting: 1 });
  } catch (err) {
    if (!(err instanceof TagSyntaxError)) throw err;
    p.count = countBefore + 1; // a broken tag still counts once, so 200 failures stay cheap
    const end = _findBrokenTagEnd(p.s, start);
    return { node: { type: 'invalid', raw: p.s.slice(start, end), error: err.message }, end };
  }
}

function _parseTopLevelRef(p, start) {
  try {
    return _parseRef(p, start);
  } catch (err) {
    if (!(err instanceof TagSyntaxError)) throw err;
    return _createInvalidHead(p.s, start, err.message);
  }
}

// An invalid node holding only the `/name{` or `@kind:` head, so the rest of the
// text stays prose.
function _createInvalidHead(s, start, error) {
  const head = _matchTagStart(s, start) ?? _matchRefStart(s, start);
  const end = start + head[0].length;
  return { node: { type: 'invalid', raw: s.slice(start, end), error }, end };
}

// Where a tag that failed to parse ends: just past its balancing `}`, found
// outside quoted strings, within one paragraph and TAG_MAX_LENGTH. Failing
// that, just past its `/name{` head.
function _findBrokenTagEnd(s, start) {
  const headEnd = start + _matchTagStart(s, start)[0].length;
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

function _skipWhitespace(s, i) {
  _WHITESPACE_RE.lastIndex = i;
  _WHITESPACE_RE.exec(s);
  return _WHITESPACE_RE.lastIndex;
}

function _expectWithinLimit(p, start, i) {
  if (i - start > TAG_MAX_LENGTH) throw new TagSyntaxError('Tag is too long');
  if (i >= p.s.length) throw new TagSyntaxError('Tag is missing its closing }');
}

// `/name{ field: value, … }` at `start`. Returns { node, end }.
function _parseTag(p, start, depth) {
  if (depth.tags > TAG_MAX_DEPTH || depth.nesting > TAG_MAX_NESTING) {
    throw new TagSyntaxError(`Tags nest at most ${TAG_MAX_DEPTH} deep`);
  }
  if (++p.count > TAG_MAX_COUNT) throw new TagSyntaxError('Too many tags in one description');
  const s = p.s;
  const head = _matchTagStart(s, start);
  const name = head[1];
  const def = TAG_REGISTRY[name];
  const found = {};
  let i = _skipWhitespace(s, start + head[0].length);
  _expectWithinLimit(p, start, i);

  if (s[i] !== '}') {
    for (;;) {
      _FIELD_NAME_RE.lastIndex = i;
      const fieldMatch = _FIELD_NAME_RE.exec(s);
      if (!fieldMatch) throw new TagSyntaxError(`Expected a field name in /${name}`);
      const fieldName = fieldMatch[0];
      if (!def.fields.some(f => f.name === fieldName)) throw new TagSyntaxError(`/${name} has no field "${fieldName}"`);
      if (_hasOwn(found, fieldName)) throw new TagSyntaxError(`/${name} sets "${fieldName}" twice`);

      i = _skipWhitespace(s, _FIELD_NAME_RE.lastIndex);
      _expectWithinLimit(p, start, i);
      if (s[i] !== ':') throw new TagSyntaxError(`Expected ":" after "${fieldName}"`);
      i = _skipWhitespace(s, i + 1);
      _expectWithinLimit(p, start, i);

      const value = _parseValue(p, i, depth, start);
      found[fieldName] = value.node;
      i = _skipWhitespace(s, value.end);
      _expectWithinLimit(p, start, i);
      if (s[i] === ',') {
        i = _skipWhitespace(s, i + 1);
        _expectWithinLimit(p, start, i);
        continue;
      }
      if (s[i] === '}') break;
      throw new TagSyntaxError(`Expected "," or "}" in /${name}`);
    }
  }

  // Rebuilt in schema order, so equal tags are equal trees.
  const fields = {};
  def.fields.forEach(f => {
    if (_hasOwn(found, f.name)) fields[f.name] = found[f.name];
  });
  return { node: { type: 'tag', name, fields }, end: i + 1 };
}

// One field value at `i`. `tagStart` is where the enclosing top-level tag began,
// for the length limit.
function _parseValue(p, i, depth, tagStart) {
  const s = p.s;
  const c = s[i];
  if (c === '[') return _parseList(p, i, depth, tagStart);
  if (c === '/') {
    if (!_matchTagStart(s, i)) throw new TagSyntaxError('Unknown tag');
    return _parseTag(p, i, { tags: depth.tags + 1, nesting: depth.nesting + 1 });
  }
  if (c === '@') {
    if (!_matchRefStart(s, i)) throw new TagSyntaxError('Unknown kind of link');
    return _parseRef(p, i);
  }
  if (c === '"') {
    const str = _parseQuotedString(p, i, tagStart);
    return { node: { type: 'word', value: str.value }, end: str.end };
  }
  _BARE_TOKEN_RE.lastIndex = i;
  const m = _BARE_TOKEN_RE.exec(s);
  if (!m) throw new TagSyntaxError('Expected a value');
  const token = m[0];
  const node = _NUMBER_RE.test(token)
    ? { type: 'number', value: parseInt(token, 10) || 0 }
    : { type: 'word', value: token };
  return { node, end: _BARE_TOKEN_RE.lastIndex };
}

function _parseList(p, start, depth, tagStart) {
  if (depth.nesting + 1 > TAG_MAX_NESTING) throw new TagSyntaxError('Lists nest too deeply');
  const s = p.s;
  const items = [];
  let i = _skipWhitespace(s, start + 1);
  _expectWithinLimit(p, tagStart, i);
  if (s[i] === ']') return { node: { type: 'list', items }, end: i + 1 };
  for (;;) {
    const value = _parseValue(p, i, { tags: depth.tags, nesting: depth.nesting + 1 }, tagStart);
    items.push(value.node);
    i = _skipWhitespace(s, value.end);
    _expectWithinLimit(p, tagStart, i);
    if (s[i] === ',') {
      i = _skipWhitespace(s, i + 1);
      _expectWithinLimit(p, tagStart, i);
      continue;
    }
    if (s[i] === ']') return { node: { type: 'list', items }, end: i + 1 };
    throw new TagSyntaxError('Expected "," or "]" in a list');
  }
}

// `@kind:id` or `@kind:"id"` at `start`.
function _parseRef(p, start) {
  const s = p.s;
  const head = _matchRefStart(s, start);
  const kind = head[1];
  const i = start + head[0].length;
  if (s[i] === '"') {
    const str = _parseQuotedString(p, i, start);
    if (!str.value) throw new TagSyntaxError('A link needs an id');
    return { node: { type: 'ref', kind, id: str.value }, end: str.end };
  }
  _REF_ID_RE.lastIndex = i;
  const m = _REF_ID_RE.exec(s);
  if (!m) throw new TagSyntaxError(`@${kind}: needs an id after the colon`);
  return { node: { type: 'ref', kind, id: m[0] }, end: _REF_ID_RE.lastIndex };
}

// `"…"` at `start`, with `\"` and `\\` escapes. Returns { value, end }.
function _parseQuotedString(p, start, limitStart) {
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

// The canonical string for a doc tree. `parseTagString()` reads it back to the
// same tree, so the editor can never save something the parser won't read.
function serializeTagTree(doc) {
  const children = doc?.children ?? [];
  return children
    .map((node, i) => {
      if (node.type === 'text') {
        const next = children[i + 1];
        return _escapeTagText(node.text, !!next && next.type !== 'text');
      }
      return serializeTagNode(node);
    })
    .join('');
}

// One node (tag, ref, value or invalid) as tag syntax.
function serializeTagNode(node) {
  switch (node?.type) {
    case 'tag':
      return _serializeTag(node);
    case 'ref':
      return `@${node.kind}:${_BARE_REF_ID_RE.test(node.id) ? node.id : _quoteTagString(node.id)}`;
    case 'number':
      return String(node.value);
    case 'word':
      return _BARE_WORD_RE.test(node.value) && !_NUMBER_RE.test(node.value) ? node.value : _quoteTagString(node.value);
    case 'list':
      return `[${node.items.map(serializeTagNode).join(', ')}]`;
    case 'invalid':
      return node.raw;
    case 'text':
      return _escapeTagText(node.text, false);
    default:
      return '';
  }
}

function _serializeTag(node) {
  const def = TAG_REGISTRY[node.name];
  if (!def) return '';
  const parts = def.fields
    .filter(f => _hasOwn(node.fields ?? {}, f.name))
    .map(f => `${f.name}: ${serializeTagNode(node.fields[f.name])}`);
  return `/${node.name}{${parts.join(', ')}}`;
}

function _quoteTagString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Prose with every tag or ref start escaped (a run of n backslashes before one
// becomes 2n+1), and a trailing run doubled when a real tag follows.
function _escapeTagText(text, isFollowedByTag) {
  let out = '';
  let i = 0;
  const startRe = /[/@]/g;
  for (;;) {
    startRe.lastIndex = i;
    const found = startRe.exec(text);
    if (!found) break;
    const j = found.index;
    if (!_isTagOrRefStart(text, j)) {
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

// Every tag and ref in a doc, depth first, each with its path from the doc
// (child index, then field names and list indexes).
function getTagTreeNodes(doc) {
  const out = [];
  const visit = (node, path) => {
    if (node.type === 'tag' || node.type === 'ref' || node.type === 'invalid') out.push({ node, path });
    if (node.type === 'tag') Object.entries(node.fields).forEach(([k, v]) => visit(v, path.concat(k)));
    if (node.type === 'list') node.items.forEach((v, i) => visit(v, path.concat(i)));
  };
  (doc?.children ?? []).forEach((node, i) => visit(node, [i]));
  return out;
}

// ─── TYPE CHECKING ───

// The field definition for a tag's field, or null.
function getTagFieldDef(tagName, fieldName) {
  return TAG_REGISTRY[tagName]?.fields.find(f => f.name === fieldName) ?? null;
}

// Whether a value node fits a field type (see TAG_REGISTRY).
function doesTagValueFitType(node, type) {
  if (!node || !type) return false;
  switch (type.kind) {
    case 'number':
      return (
        node.type === 'number' &&
        (type.allowNegative || node.value >= 0) &&
        (type.min === undefined || node.value >= type.min)
      );
    case 'enum':
      return node.type === 'word' && type.values.includes(node.value);
    case 'stat':
      return node.type === 'word' && TAG_STAT_TARGETS.some(t => t.id === node.value);
    case 'ref':
      return node.type === 'ref' && type.kinds.includes(node.kind);
    case 'effect':
      return node.type === 'tag' && !!TAG_REGISTRY[node.name]?.isEffect;
    case 'option':
      return (
        (node.type === 'tag' && !!TAG_REGISTRY[node.name]?.isEffect) ||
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
function canFieldAccept(tagName, fieldName, node, tagNode = null) {
  const field = getTagFieldDef(tagName, fieldName);
  if (!field || !doesTagValueFitType(node, field.type)) return false;
  if (field.onlyFor && tagNode) return field.onlyFor.includes(tagNode.fields?.what?.kind);
  return true;
}

// The tag names whose tags fit a field type, for the `/` menu in a slot.
// `null` (prose) accepts every tag.
function getTagNamesAcceptedBy(type) {
  const accepting = type?.kind === 'list' ? type.of : type;
  return Object.keys(TAG_REGISTRY).filter(
    name => !accepting || doesTagValueFitType({ type: 'tag', name, fields: {} }, accepting),
  );
}

// The ref kinds that fit a field type, for the `@` menu in a slot. `null`
// (prose) accepts every kind.
function getRefKindsAcceptedBy(type) {
  const accepting = type?.kind === 'list' ? type.of : type;
  return TAG_REF_KINDS.map(k => k.id).filter(
    kind => !accepting || doesTagValueFitType({ type: 'ref', kind, id: '' }, accepting),
  );
}

// What is wrong with a tag and everything nested in it, as
// [{ path, message }] with paths relative to the tag. Empty when sound.
function getTagProblems(tagNode, path = []) {
  const def = TAG_REGISTRY[tagNode?.name];
  if (!def) return [{ path, message: 'Unknown tag' }];
  const problems = [];
  const what = tagNode.fields.what;

  def.fields.forEach(field => {
    const value = tagNode.fields[field.name];
    const at = path.concat(field.name);
    if (value === undefined) {
      if (field.isRequired) problems.push({ path: at, message: `/${tagNode.name} needs a ${field.name}` });
      return;
    }
    if (field.onlyFor && !field.onlyFor.includes(what?.kind)) {
      problems.push({
        path: at,
        message: `"${field.name}" only applies when granting a ${field.onlyFor.join(' or ')}`,
      });
    }
    _collectValueProblems(value, field.type, at, problems);
  });

  // A choice that asks for more picks than it offers can never be completed.
  if (tagNode.name === 'choice') {
    const count = tagNode.fields.count?.value;
    const options = tagNode.fields.options?.items;
    if (options && !options.length)
      problems.push({ path: path.concat('options'), message: 'This choice offers no options' });
    else if (options && count > options.length) {
      problems.push({ path: path.concat('count'), message: `Asks for ${count} picks but offers ${options.length}` });
    }
  }
  return problems;
}

function _collectValueProblems(value, type, at, problems) {
  if (type.kind === 'list') {
    if (value.type !== 'list') {
      problems.push({ path: at, message: 'Expected a list' });
      return;
    }
    value.items.forEach((item, i) => _collectValueProblems(item, type.of, at.concat(i), problems));
    return;
  }
  if (!doesTagValueFitType(value, type)) {
    problems.push({ path: at, message: `That doesn't fit here (${_describeTagType(type)})` });
    return;
  }
  if (value.type === 'tag') problems.push(...getTagProblems(value, at));
}

function _describeTagType(type) {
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

// ─── REF LOOKUPS ───
// Read the registries at call time (they load after this file). Each kind's
// entries are built once per `_getRefIndexKey()`.

const refEntriesMemo = new Map(); // kind → { key, list, byId }

function _getRefIndexKey() {
  return getHomebrewUsableKey() + '|' + Object.keys(state.db).length;
}

function _getRefIndex(kind) {
  const key = _getRefIndexKey();
  const hit = refEntriesMemo.get(kind);
  if (hit && hit.key === key) return hit;
  const def = TAG_REF_KINDS.find(k => k.id === kind);
  const list = (def ? def.getEntries() : []).map(e => ({ ...e, kind, searchName: e.name.toLowerCase() }));
  const index = { key, list, byId: new Map(list.map(e => [e.id, e])) };
  refEntriesMemo.set(kind, index);
  return index;
}

// Every entry of one ref kind: [{ kind, id, name, detail?, isHomebrew? }].
function getRefEntries(kind) {
  return _getRefIndex(kind).list;
}

// The entry a ref points at, or null when it is gone or not enabled.
function resolveRef(kind, id) {
  return TAG_REF_KIND_IDS.has(kind) ? (_getRefIndex(kind).byId.get(id) ?? null) : null;
}

// The name to show for a ref: the entry's current name, or the bare id.
function getRefDisplayName(kind, id) {
  return resolveRef(kind, id)?.name ?? id;
}

// The `@` menu's matches for `query`, grouped by kind: [{ kind, label, entries }].
// "spell:mend" narrows to one kind. Groups are ordered by their best match, so
// the first entry of the first group is the one Enter takes. Each entry carries
// `matchIndex` for highlighting.
function searchRefs(query, { kinds = null, perGroup = 5 } = {}) {
  let q = String(query ?? '')
    .trim()
    .toLowerCase();
  let allowed = kinds ?? TAG_REF_KINDS.map(k => k.id);
  const narrowed = /^([a-z-]+):(.*)$/.exec(q);
  if (narrowed && TAG_REF_KIND_IDS.has(narrowed[1])) {
    allowed = allowed.filter(k => k === narrowed[1]);
    q = narrowed[2];
  }

  const groups = [];
  TAG_REF_KINDS.forEach((def, order) => {
    if (!allowed.includes(def.id)) return;
    const ranked = _rankByName(getRefEntries(def.id), q);
    if (ranked.length)
      groups.push({ kind: def.id, label: def.label, order, best: ranked[0].score, entries: ranked.slice(0, perGroup) });
  });
  groups.sort((a, b) => a.best - b.best || a.order - b.order);
  return groups.map(({ kind, label, entries }) => ({ kind, label, entries }));
}

// The `/` menu's matches for `query`, limited to tags that fit `type` (null in prose).
function searchTags(query, type = null) {
  const entries = getTagNamesAcceptedBy(type).map(name => ({
    name,
    label: TAG_REGISTRY[name].label,
    description: TAG_REGISTRY[name].description,
    icon: TAG_REGISTRY[name].icon,
    searchName: name,
  }));
  return _rankByName(
    entries,
    String(query ?? '')
      .trim()
      .toLowerCase(),
  );
}

// Prefix matches first, then word-start, then substring; ties by name. Each
// result gains `score` and `matchIndex`.
function _rankByName(entries, q) {
  if (!q) return entries.map(e => ({ ...e, score: 0, matchIndex: -1 }));
  const out = [];
  entries.forEach(e => {
    const at = e.searchName.indexOf(q);
    if (at === -1) return;
    if (at === 0) {
      out.push({ ...e, score: 0, matchIndex: 0 });
      return;
    }
    const wordAt = _findWordStartMatch(e.searchName, q);
    out.push(wordAt !== -1 ? { ...e, score: 1, matchIndex: wordAt } : { ...e, score: 2, matchIndex: at });
  });
  return out.sort((a, b) => a.score - b.score || a.searchName.localeCompare(b.searchName));
}

// Where `q` first starts a word in `name` (after a space, hyphen or other
// non-letter), or -1.
function _findWordStartMatch(name, q) {
  for (let at = name.indexOf(q, 1); at !== -1; at = name.indexOf(q, at + 1)) {
    if (/[^a-z0-9]/.test(name[at - 1])) return at;
  }
  return -1;
}

function _getSpellRefEntries() {
  const homebrewIds = new Set(getUsableHomebrewOfKind('spell').map(e => e.id));
  return getAllSpells().map(s => ({
    id: s.id,
    name: s.name,
    detail: s.level === 0 ? 'Cantrip' : `Level ${s.level}`,
    isHomebrew: homebrewIds.has(s.id),
  }));
}

// Placeable templates only: an `abstract` family header is never a thing to grant.
function _getItemRefEntries() {
  return Object.values(state.db)
    .filter(t => t && t.id && t.name && !t.abstract)
    .map(t => ({ id: t.id, name: t.name, isHomebrew: !!t._homebrew }));
}

function _getSubclassRefEntries() {
  const out = [];
  getAllClasses().forEach(c =>
    (c.subclasses ?? []).forEach(sc =>
      out.push({ id: sc.id, name: sc.name, detail: c.name, isHomebrew: !!(c.homebrew || sc.homebrew) }),
    ),
  );
  return out;
}

// Class and subclass features, then species traits; `detail` says whose.
function _getFeatureRefEntries() {
  const out = [];
  getAllClasses().forEach(c => {
    c.features.forEach(f => out.push({ id: f.id, name: f.name, detail: c.name, isHomebrew: !!c.homebrew }));
    (c.subclasses ?? []).forEach(sc =>
      sc.features.forEach(f =>
        out.push({ id: f.id, name: f.name, detail: sc.name, isHomebrew: !!(c.homebrew || sc.homebrew) }),
      ),
    );
  });
  getAllSpecies().forEach(s =>
    s.traits.forEach(t => out.push({ id: t.id, name: t.name, detail: s.name, isHomebrew: !!s.homebrew })),
  );
  return out;
}

// Fixed lists keyed by a slug of the name ("Thieves' Tools" → thieves-tools).
function _getNamedRefEntries(names) {
  return names.map(name => ({
    id: name
      .toLowerCase()
      .replace(/'/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    name,
  }));
}
