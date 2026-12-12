// =============================================================================
// FEATS — the feat registry, the sheet's Feats section, and the feat picker
// =============================================================================
// A registry over `data/feats.json`, read the same blocking way as classes and
// species. A character holds a feat two ways: a feature card that grants one
// (ASI, Fighting Style, Epic Boon, Versatile) saves `{ feat: id }` in
// `featureChoices` under its own card key, and a feat added by hand (the
// background's Origin feat) is an entry in `character.feats`. Either way the
// feat's card key is `feat:<key>`, where its own +1 pick is saved.
'use strict';

const FEAT_CATEGORIES = [
  { id: 'origin', label: 'Origin' },
  { id: 'general', label: 'General' },
  { id: 'fighting-style', label: 'Fighting Style' },
  { id: 'epic-boon', label: 'Epic Boon' },
];
const FEAT_ARMOR_LABELS = { light: 'Light Armor', medium: 'Medium Armor', heavy: 'Heavy Armor', shields: 'Shield' };
const FEAT_PICKER_ALL = 'all'; // the category filter value that shows every category

let DEFAULT_FEATS = [];

// Last signature the feat cards were drawn for (see _getFeatsSignature).
let featsSig = null;

// What the open picker may offer: { grantKey, category, isAnyCategory, isAsiExcluded }.
// `grantKey` is null for a feat added by hand.
let featPickerScope = null;
let featPickerCategory = FEAT_PICKER_ALL;
// Which picker rows are unfolded to show their description; reset on open.
const featPickerExpanded = new Set();

// ─── LOADING THE FEATS ───

function _loadDefaultFeats() {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'data/feats.json', false); // synchronous
    xhr.send();
    if (xhr.status !== 200) throw new Error(`HTTP ${xhr.status}`);
    // A host answering unknown paths with its index page would "find" a list
    // made of HTML — the guard class-features.js uses.
    const body = xhr.responseText.trim();
    if (body.startsWith('<')) throw new Error('not JSON');
    DEFAULT_FEATS = sanitizeFeatList(JSON.parse(body).feats);
  } catch (e) {
    DEFAULT_FEATS = []; // not fatal — the sheet is usable with no feats known
  }
}

// Cleans a raw feat list into the registry's shape, dropping entries with no id
// or name. Shared with homebrew-share.js.
function sanitizeFeatList(raw) {
  if (!Array.isArray(raw)) return [];
  const categoryIds = FEAT_CATEGORIES.map(c => c.id);
  return raw
    .map(f => {
      const id = String(f?.id ?? '').trim();
      const name = String(f?.name ?? '').trim();
      if (!id || !name) return null;
      return {
        id,
        name,
        category: categoryIds.includes(f.category) ? f.category : 'general',
        prerequisite: String(f.prerequisite ?? '').trim(),
        requires: _sanitizeFeatRequires(f.requires),
        isRepeatable: f.repeatable === true,
        abilityIncrease: _sanitizeAbilityIncrease(f.abilityIncrease),
        description: normalizeDescription(f.description), // class-features.js
      };
    })
    .filter(Boolean);
}

function _sanitizeFeatRequires(raw) {
  const abilityIds = ABILITIES.map(a => a.id);
  const level = parseInt(raw?.level, 10);
  const abilityMin = parseInt(raw?.abilityMin, 10);
  const abilities = (Array.isArray(raw?.abilities) ? raw.abilities : []).filter(a => abilityIds.includes(a));
  return {
    level: Number.isFinite(level) ? level : 0,
    abilities,
    abilityMin: abilities.length && Number.isFinite(abilityMin) ? abilityMin : 0,
    armor: FEAT_ARMOR_LABELS[raw?.armor] ? raw.armor : '',
    spellcasting: raw?.spellcasting === true,
    fightingStyle: raw?.fightingStyle === true,
  };
}

// The +1 a feat grants, or null. An empty ability list means any of the six.
function _sanitizeAbilityIncrease(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const abilityIds = ABILITIES.map(a => a.id);
  const listed = (Array.isArray(raw.abilities) ? raw.abilities : []).filter(a => abilityIds.includes(a));
  const max = parseInt(raw.max, 10);
  return { abilities: listed.length ? [...new Set(listed)] : abilityIds, max: Number.isFinite(max) ? max : 20 };
}

_loadDefaultFeats();

// ─── THE REGISTRY ───

// Every usable feat: the defaults, then usable homebrew (homebrew-share.js).
function getAllFeats() {
  return getFeatsWithHomebrew(DEFAULT_FEATS);
}

// A feat by id, or null.
function findFeatById(id) {
  return getAllFeats().find(f => f.id === id) ?? null;
}

// "Origin", "Fighting Style"; the id itself for one the app does not know.
function getFeatCategoryLabel(id) {
  return FEAT_CATEGORIES.find(c => c.id === id)?.label ?? id;
}

// ─── THE CHARACTER'S FEATS ───

// Every feat the character holds, as feature-card rows: those picked on a card
// or added by hand (getPickedFeatRows()), then those a homebrew tag grants.
function getCharacterFeatRows(character) {
  return [...getPickedFeatRows(character), ...getGrantedFeatRows(character)];
}

// The feats chosen on an owned feature or trait first, in sheet order, then
// those added by hand. A row's `id` is its key, so its card key is `feat:<key>`.
// Shared with effects.js, which walks these for tags.
function getPickedFeatRows(character) {
  const rows = [];
  const addGranted = (featureRows, scope) =>
    featureRows.forEach(row => {
      const key = getFeatureCardKey(row, scope);
      const feat = findFeatById(character?.featureChoices?.[key]?.feat);
      if (feat) rows.push(buildFeatRow(feat, key, _getGrantLabel(row)));
    });
  addGranted(getOwnedSpeciesTraitRows(character), 'species');
  addGranted(getOwnedClassFeatureRows(character), 'class');

  (Array.isArray(character?.feats) ? character.feats : []).forEach(entry => {
    const feat = findFeatById(entry?.id);
    if (feat && entry.key) rows.push(buildFeatRow(feat, entry.key, '', true));
  });
  return rows;
}

// "Fighter 4 · Ability Score Improvement", "Human · Versatile".
function _getGrantLabel(row) {
  if (row.speciesName) return `${row.speciesName} · ${row.name}`;
  return `${row.className} ${row.level} · ${row.name}`;
}

// One feat as a feature-card row under `key`; `grantLabel` says what gave it.
// Shared with effects.js, for a feat a tag grants.
function buildFeatRow(feat, key, grantLabel, isHandAdded = false) {
  const prereq = feat.prerequisite ? `*Prerequisite: ${feat.prerequisite}*\n\n` : '';
  const category = getFeatCategoryLabel(feat.category);
  // "Fighter 1 · Fighting Style" already says the category; don't say it twice.
  const tag = !grantLabel ? category : grantLabel.endsWith(category) ? grantLabel : `${category} · ${grantLabel}`;
  return {
    ...feat,
    id: key,
    featId: feat.id,
    isFeat: true,
    isHandAdded,
    owned: true,
    level: 1,
    unlocks: [],
    options: [],
    tag,
    description: prereq + feat.description,
  };
}

// Ids of the feats the character holds, counted, so a repeat can be refused.
function _getHeldFeatIds(character, ignoreGrantKey) {
  return getCharacterFeatRows(character)
    .filter(row => row.id !== ignoreGrantKey)
    .map(row => row.featId);
}

// Why the character cannot take this feat, or '' when they can.
function getFeatPrerequisiteProblem(feat, character) {
  const req = feat.requires;
  const level = parseInt(character?.level, 10) || 1;
  if (req.level && level < req.level) return `Needs level ${req.level}`;
  if (req.abilities.length) {
    const isMet = req.abilities.some(id => getEffectiveAbilityScore(character, id) >= req.abilityMin);
    if (!isMet) {
      const names = req.abilities.map(id => ABILITIES.find(a => a.id === id)?.label ?? id);
      return `Needs ${names.join(' or ')} ${req.abilityMin}+`;
    }
  }
  if (req.armor && !hasArmorTraining(character, req.armor)) return `Needs ${FEAT_ARMOR_LABELS[req.armor]} Training`;
  if (req.spellcasting && !hasSpellcastingFeature(character)) return 'Needs Spellcasting or Pact Magic';
  if (req.fightingStyle && !hasFightingStyleFeature(character)) return 'Needs the Fighting Style feature';
  return '';
}

// ─── THE SECTION ───

// The section changes only with what grants feats, the picks, and the hand-added
// list; `renderCharacterSheet()` calls it on every keystroke, so this gates the rebuild.
function _getFeatsSignature() {
  const c = state.character || {};
  return [
    getClassEntries(c)
      .map(e => `${e.name}:${e.level}:${e.subclass}`)
      .join('␟'),
    c.level ?? '',
    c.race || '',
    JSON.stringify(c.feats ?? []),
    getFeatureChoicesSignature(c),
    getHomebrewUsableKey(), // a homebrew class or species can grant a feat
    getEffectsSignature(c), // a tag can grant a feat
    // A +1 button is disabled at the cap, so the scores it offers are part of the look.
    ABILITIES.map(a => getEffectiveAbilityScore(c, a.id)).join(','),
  ].join('‖');
}

// Draws the Feats section of the sheet.
function renderFeats() {
  const box = document.getElementById('sheet-feats');
  if (!box) return;
  document.getElementById('feat-add-btn').classList.toggle('hidden', isReadOnly());

  const sig = _getFeatsSignature();
  if (sig === featsSig) return;
  featsSig = sig;

  box.textContent = '';
  const rows = getCharacterFeatRows(state.character);
  if (!rows.length) {
    box.appendChild(buildFeatureNote('No feats yet. Your background grants an Origin feat; add it with + Add.'));
    return;
  }
  rows.forEach(row => box.appendChild(_buildFeatCard(row)));
}

// A feature card, plus a Remove button on one added by hand (a granted feat is
// removed from the card that granted it).
function _buildFeatCard(row) {
  const card = buildFeatureCard(row, { badge: false, scope: 'feat' });
  if (row.isHandAdded && !isReadOnly()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-sm feat-remove-btn';
    btn.dataset.featKey = row.id;
    btn.textContent = 'Remove';
    btn.title = 'Remove this feat, and take back its ability score increase';
    card.querySelector('.feature-name').appendChild(btn);
  }
  return card;
}

function _removeHandAddedFeat(key) {
  if (isReadOnly()) return;
  // Its +1, its tag picks, and anything those granted.
  const touchesStrength = undoTagGrantsUnder(getFeatureCardKey({ id: key }, 'feat'));
  state.character.feats = (state.character.feats ?? []).filter(e => e.key !== key);
  commitSheetEdit(touchesStrength ? 'abilities.str' : 'feats');
}

// Unique within one character; never reused, so a stale pick can't attach to a new feat.
function _createFeatKey() {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ─── THE PICKER ───

// Opens the feat picker. `scope` is what a feature card allows (see
// `_getFeatPickerScope()` in feature-choices.js); none means a feat added by hand.
function openFeatPicker(scope) {
  if (isReadOnly()) return;
  featPickerScope = scope ?? { grantKey: null, category: null, isAnyCategory: true, isAsiExcluded: false };
  featPickerCategory = featPickerScope.category ?? FEAT_PICKER_ALL;
  featPickerExpanded.clear();
  document.getElementById('feat-picker-search').value = '';
  document.getElementById('feat-picker-ignore-prereq').checked = false;
  _renderFeatPickerTitle();
  _renderFeatPickerCategories();
  _renderFeatPickerList();
  showModal('feat-picker-modal');
  document.getElementById('feat-picker-search').focus();
}

function _renderFeatPickerTitle() {
  const { grantKey, category, isAnyCategory } = featPickerScope;
  const isLocked = category && !isAnyCategory;
  document.getElementById('feat-picker-title').textContent = isLocked
    ? `Choose ${category === 'origin' ? 'an' : 'a'} ${getFeatCategoryLabel(category)} Feat`
    : 'Choose a Feat';
  document.getElementById('feat-picker-note').textContent = grantKey
    ? 'Feats you don’t qualify for are greyed out.'
    : 'Add a feat from your background, or one your DM grants.';
}

// The category chips; a feature that names one category locks the picker to it.
function _renderFeatPickerCategories() {
  const box = document.getElementById('feat-picker-categories');
  box.textContent = '';
  const { category, isAnyCategory } = featPickerScope;
  const choices = category && !isAnyCategory ? [category] : [FEAT_PICKER_ALL, ...FEAT_CATEGORIES.map(c => c.id)];
  choices.forEach(id => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'feature-choice-btn';
    btn.dataset.category = id;
    btn.textContent = id === FEAT_PICKER_ALL ? 'All' : getFeatCategoryLabel(id);
    btn.setAttribute('aria-pressed', String(id === featPickerCategory));
    box.appendChild(btn);
  });
}

// The feats the picker shows now, each with why it can't be taken ('' when it can).
function _getFeatPickerEntries() {
  const query = document.getElementById('feat-picker-search').value.trim().toLowerCase();
  const isIgnoringPrereqs = document.getElementById('feat-picker-ignore-prereq').checked;
  const held = _getHeldFeatIds(state.character, featPickerScope.grantKey);

  return getAllFeats()
    .filter(f => featPickerCategory === FEAT_PICKER_ALL || f.category === featPickerCategory)
    .filter(f => !(featPickerScope.isAsiExcluded && isAsiFeatureName(f.name)))
    .filter(f => !query || f.name.toLowerCase().includes(query))
    .map(feat => {
      let problem = '';
      if (!feat.isRepeatable && held.includes(feat.id)) problem = 'Already taken';
      else if (!isIgnoringPrereqs) problem = getFeatPrerequisiteProblem(feat, state.character);
      return { feat, problem };
    });
}

function _renderFeatPickerList() {
  const list = document.getElementById('feat-picker-list');
  list.textContent = '';
  const entries = _getFeatPickerEntries();
  if (!entries.length) {
    list.appendChild(buildFeatureNote('No feats match.'));
    return;
  }
  entries.forEach(entry => list.appendChild(_buildFeatPickerRow(entry)));
}

function _buildFeatPickerRow({ feat, problem }) {
  const isExpanded = featPickerExpanded.has(feat.id);
  const row = document.createElement('div');
  row.className = 'feat-option' + (problem ? ' unavailable' : '') + (isExpanded ? ' expanded' : '');
  row.dataset.featId = feat.id;

  const head = document.createElement('div');
  head.className = 'feat-option-head';

  const nameBtn = document.createElement('button');
  nameBtn.type = 'button';
  nameBtn.className = 'feat-option-name';
  nameBtn.setAttribute('aria-expanded', String(isExpanded));
  nameBtn.textContent = feat.name;
  nameBtn.title = isExpanded ? 'Hide the description' : 'Read the description';

  const meta = document.createElement('span');
  meta.className = 'feat-option-meta';
  meta.textContent = [
    getFeatCategoryLabel(feat.category),
    feat.prerequisite,
    feat.isRepeatable ? 'Repeatable' : '',
    feat.homebrew ? 'Homebrew' : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const take = document.createElement('button');
  take.type = 'button';
  take.className = 'btn-sm feat-option-take';
  take.textContent = 'Take';
  take.disabled = !!problem;
  if (problem) take.title = problem;

  head.append(nameBtn, take);
  row.append(head, meta);

  if (problem) {
    const why = document.createElement('span');
    why.className = 'feat-option-problem';
    why.textContent = problem;
    row.appendChild(why);
  }
  if (isExpanded) {
    const desc = document.createElement('div');
    desc.className = 'feature-desc feat-option-desc';
    renderMarkdownInto(desc, feat.description);
    row.appendChild(desc);
  }
  return row;
}

// Gives the character the feat: as the grant of the card that opened the picker
// (replacing what it granted before), or as a hand-added entry.
function _takeFeat(featId) {
  if (isReadOnly() || !findFeatById(featId)) return;
  const { grantKey } = featPickerScope;
  hideModal('feat-picker-modal');

  if (!grantKey) {
    state.character.feats = [...(state.character.feats ?? []), { key: _createFeatKey(), id: featId }];
    commitSheetEdit('feats');
    return;
  }
  const touchesStrength = clearFeatureChoice(grantKey);
  state.character.featureChoices = { ...(state.character.featureChoices ?? {}), [grantKey]: { feat: featId } };
  commitSheetEdit(touchesStrength ? 'abilities.str' : 'featureChoices');
}

function _onFeatPickerClick(e) {
  const chip = e.target.closest('#feat-picker-categories button');
  if (chip) {
    featPickerCategory = chip.dataset.category;
    _renderFeatPickerCategories();
    _renderFeatPickerList();
    return;
  }
  const row = e.target.closest('.feat-option');
  if (!row) return;
  const featId = row.dataset.featId;
  if (e.target.closest('.feat-option-take')) {
    _takeFeat(featId);
    return;
  }
  if (e.target.closest('.feat-option-name')) {
    if (!featPickerExpanded.delete(featId)) featPickerExpanded.add(featId);
    _renderFeatPickerList();
  }
}

document.getElementById('feat-add-btn').addEventListener('click', () => openFeatPicker(null));
document.getElementById('sheet-feats').addEventListener('click', e => {
  const btn = e.target.closest('.feat-remove-btn');
  if (btn) _removeHandAddedFeat(btn.dataset.featKey);
});
document.getElementById('feat-picker-modal').addEventListener('click', _onFeatPickerClick);
document.getElementById('feat-picker-search').addEventListener('input', _renderFeatPickerList);
document.getElementById('feat-picker-ignore-prereq').addEventListener('change', _renderFeatPickerList);
