// =============================================================================
// TAG CHIPS — tags and refs drawn as read-only chips, and the hover card a ref opens
// =============================================================================
'use strict';

// markdown.js lifts each tag and ref out of a description before parsing it and
// asks `buildTagChip()` for its element afterwards, so chips are built here with
// `createElement` and `textContent` only: tag text comes from other players and
// is never handed to the browser as HTML. A ref chip carries its kind and id as
// data attributes, and one delegated listener below opens its hover card, so a
// chip cloned out of a description cache still works.

const REF_HOVER_DELAY_MS = 300;

// What one thing of each ref kind is called, for a card's subtitle.
const REF_KIND_SINGULAR = {
  spell: 'Spell', feat: 'Feat', item: 'Item', class: 'Class', subclass: 'Subclass', species: 'Species',
  background: 'Background', feature: 'Feature', ability: 'Ability', skill: 'Skill', save: 'Saving Throw',
  armor: 'Armor Training', weapon: 'Weapon Proficiency', tool: 'Tool', language: 'Language',
  condition: 'Condition', 'damage-type': 'Damage Type',
};

let refHoverTimer = null;
let hoveredRefChip = null;

// ─── BUILDING CHIPS ───

// The read-only element for one tag, ref or invalid node.
function buildTagChip(node) {
  if (node.type === 'ref') return _buildRefChip(node);
  if (node.type === 'tag') return _buildEffectChip(node);
  if (node.type === 'invalid') {
    // Does nothing on the sheet; shown as its own text so nothing the author wrote disappears.
    const span = _createChipSpan('tag-invalid');
    span.textContent = node.raw;
    span.title = `Not a working tag: ${node.error}`;
    return span;
  }
  return document.createTextNode(serializeTagNode(node));
}

function _createChipSpan(className) {
  const span = document.createElement('span');
  span.className = className;
  return span;
}

// A link to a thing in the app, showing its current name. A ref to something
// gone or not enabled shows its id, struck through.
function _buildRefChip(node) {
  const entry = resolveRef(node.kind, node.id);
  const chip = _createChipSpan('tag-chip tag-ref');
  chip.dataset.refKind = node.kind;
  chip.dataset.refId = node.id;
  chip.textContent = entry ? entry.name : node.id;
  if (!entry) {
    chip.classList.add('missing');
    chip.title = `Not found: no ${(REF_KIND_SINGULAR[node.kind] ?? node.kind).toLowerCase()} “${node.id}” is enabled here`;
  }
  return chip;
}

// "+1 Strength", "Gain Mending", "Expertise in Arcana", "Choose 1: … or …".
// A tag with a problem (a missing field) is marked and says why on hover.
function _buildEffectChip(node) {
  const chip = _createChipSpan(`tag-chip tag-effect tag-${node.name}`);
  chip.dataset.tag = node.name;
  const f = node.fields;
  switch (node.name) {
    case 'stat':   chip.textContent = _getStatChipText(f); break;
    case 'grant':  _fillGrantChip(chip, f); break;
    case 'prof':   chip.append(f.level?.value === 'expertise' ? 'Expertise in ' : 'Proficiency in ', _buildValueChip(f.what)); break;
    case 'choice': _fillChoiceChip(chip, f); break;
  }
  const problems = getTagProblems(node);
  if (problems.length) {
    chip.classList.add('has-problems');
    chip.title = problems.map(p => p.message).join('\n');
  }
  return chip;
}

// A field value as a chip: a ref or tag gets its own, a missing one a "?".
function _buildValueChip(value) {
  if (!value) return _createMissingValue();
  if (value.type === 'ref' || value.type === 'tag') return buildTagChip(value);
  return document.createTextNode(serializeTagNode(value));
}

function _createMissingValue() {
  const span = _createChipSpan('tag-missing');
  span.textContent = '?';
  return span;
}

function _getStatChipText(f) {
  const label = TAG_STAT_TARGETS.find(t => t.id === f.stat?.value)?.label ?? '?';
  const value = typeof f.value?.value === 'number' ? f.value.value : null;
  const max = typeof f.max?.value === 'number' ? ` (max ${f.max.value})` : '';
  if (f.op?.value === 'set') return `${label} becomes ${value ?? '?'}${max}`;
  if (value === null) return `${f.op?.value === 'subtract' ? '−' : '+'}? ${label}${max}`;
  const signed = f.op?.value === 'subtract' ? -value : value;
  return `${signed < 0 ? '−' : '+'}${Math.abs(signed)} ${label}${max}`;
}

function _fillGrantChip(chip, f) {
  const count = f.count?.value;
  chip.append('Gain ', count > 1 ? `${count} × ` : '', _buildValueChip(f.what));
  const extras = [];
  if (f.prepared?.value === 'always') extras.push('always prepared');
  if (f.prepared?.value === 'known') extras.push('known');
  if (typeof f.uses?.value === 'number') extras.push(`${f.uses.value} use${f.uses.value === 1 ? '' : 's'}`);
  if (extras.length) chip.append(` (${extras.join(', ')})`);
}

// "Choose 1: +1 Strength or +1 Dexterity". Read-only here; picking is Stage 4.
function _fillChoiceChip(chip, f) {
  const count = f.count?.value;
  const options = f.options?.items ?? [];
  const label = _createChipSpan('tag-choice-label');
  label.textContent = `Choose ${typeof count === 'number' ? count : '?'}:`;
  chip.append(label, ' ');
  if (!options.length) { chip.append(_createMissingValue()); return; }
  const separator = count === 1 ? ' or ' : ', ';
  options.forEach((option, i) => {
    if (i) chip.append(separator);
    chip.append(_buildValueChip(option));
  });
}

// ─── THE REF HOVER CARD ───
// Spells open the spell card, items the item tooltip; everything else a small
// card in the item tooltip's element with its name, what it is, and its text.

document.addEventListener('pointerover', e => {
  const chip = e.target.closest?.('.tag-ref');
  if (!chip || chip === hoveredRefChip) return;
  _hideRefHoverCard();
  hoveredRefChip = chip;
  const { clientX: x, clientY: y } = e;
  refHoverTimer = setTimeout(() => _showRefHoverCard(chip, x, y), REF_HOVER_DELAY_MS);
});

document.addEventListener('pointerout', e => {
  if (!hoveredRefChip) return;
  if (e.relatedTarget && hoveredRefChip.contains(e.relatedTarget)) return;
  if (!hoveredRefChip.contains(e.target)) return;
  _hideRefHoverCard();
});

function _hideRefHoverCard() {
  clearTimeout(refHoverTimer);
  refHoverTimer = null;
  if (!hoveredRefChip) return;
  hoveredRefChip = null;
  hideSpellHoverCard();
  clearTooltip();
}

function _showRefHoverCard(chip, x, y) {
  if (!chip.isConnected) return;
  const { refKind: kind, refId: id } = chip.dataset;
  if (kind === 'spell' && showSpellCardAt(id, x, y)) return;
  if (kind === 'item' && state.db[id]) { showTemplateTooltip(id, x, y); return; }
  const info = _getRefCardInfo(kind, id);
  _renderRefInfoCard(info, x, y);
}

// { title, subtitle, description } for a ref's card. Description is Markdown.
function _getRefCardInfo(kind, id) {
  const entry = resolveRef(kind, id);
  const what = REF_KIND_SINGULAR[kind] ?? kind;
  if (!entry) {
    return { title: id, subtitle: `${what} · not found`,
      description: `This links to a ${what.toLowerCase()} that doesn't exist or isn't enabled here.` };
  }
  const info = { title: entry.name, subtitle: entry.detail ? `${what} · ${entry.detail}` : what, description: '' };
  switch (kind) {
    case 'feat':       return { ...info, ..._getFeatCardInfo(id) };
    case 'feature':    return { ...info, description: _findTagFeatureById(id)?.description ?? '' };
    case 'condition':  return { ...info, description: getStatusById(id)?.description ?? '' };
    case 'class':      return { ...info, subtitle: _getClassCardSubtitle(findClassByName(id)) };
    case 'species':    return { ...info, ..._getSpeciesCardInfo(findSpeciesByName(id)) };
    case 'background': return { ...info, description: getUsableHomebrewOfKind('background').find(b => b.id === id)?.description ?? '' };
    case 'skill': {
      const ability = ABILITIES.find(a => a.id === SKILLS.find(s => s.id === id)?.ability);
      return ability ? { ...info, subtitle: `Skill · ${ability.label}` } : info;
    }
    default:           return info;
  }
}

function _getFeatCardInfo(id) {
  const feat = findFeatById(id);
  if (!feat) return {};
  const prereq = feat.prerequisite ? ` · Prerequisite: ${feat.prerequisite}` : '';
  return { subtitle: `${getFeatCategoryLabel(feat.category)} Feat${prereq}`, description: feat.description };
}

function _getClassCardSubtitle(def) {
  const casting = { full: 'Full caster', half: 'Half caster', pact: 'Pact Magic' }[def?.spellcasting];
  return ['Class', def?.hitDie ? `${def.hitDie} hit die` : '', casting].filter(Boolean).join(' · ');
}

function _getSpeciesCardInfo(def) {
  if (!def) return {};
  return {
    subtitle: ['Species', def.size, def.speed != null ? `${def.speed} ft.` : ''].filter(Boolean).join(' · '),
    description: def.traits.map(t => `- ${t.name}`).join('\n'),
  };
}

// A class or subclass feature, or a species trait, by id.
function _findTagFeatureById(id) {
  for (const c of getAllClasses()) {
    const own = c.features.find(f => f.id === id);
    if (own) return own;
    for (const sc of c.subclasses ?? []) {
      const sub = sc.features.find(f => f.id === id);
      if (sub) return sub;
    }
  }
  for (const s of getAllSpecies()) {
    const trait = s.traits.find(t => t.id === id);
    if (trait) return trait;
  }
  return null;
}

function _renderRefInfoCard({ title, subtitle, description }, x, y) {
  const el = document.getElementById('item-tooltip');
  el.textContent = '';
  const header = document.createElement('div');
  header.className = 'tip-header';
  const name = _createChipSpan('tip-name');
  name.textContent = title;
  header.appendChild(name);
  const sub = document.createElement('div');
  sub.className = 'tip-row tag-tip-subtitle';
  sub.textContent = subtitle;
  el.append(header, sub);
  if (description) {
    const desc = document.createElement('div');
    desc.className = 'tip-desc';
    renderMarkdownInto(desc, description);
    el.appendChild(desc);
  }
  showTooltipAt(el, x, y);
}
