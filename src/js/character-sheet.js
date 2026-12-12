// =============================================================================
// CHARACTER SHEET — Page one of the 2024 sheet, rendered from state.character
// =============================================================================
// The other view of a character, opposite the inventory; reads and writes
// `state.character` and owns no data. What the rules derive (modifiers,
// proficiency bonus, skills, saves, passive Perception, initiative) is text;
// what they cannot settle (AC, speed, HP, hit dice) is an input. Boxes are built
// once and written into, never rebuilt, so an input never loses focus mid-keystroke.
'use strict';

const PROF_TITLES = ['Not proficient', 'Proficient', 'Expertise'];

// The typed inputs a `/stat` tag can add to, by the stat id tags.js names them.
const SHEET_STAT_INPUTS = [
  { stat: 'ac', path: 'ac' },
  { stat: 'speed', path: 'speed' },
  { stat: 'hp-max', path: 'hp.max' },
];

// The free-text proficiency fields, and the ref kind whose granted entries each lists.
const SHEET_GRANTED_PROF_NOTES = [
  { path: 'weaponProf', refKind: 'weapon' },
  { path: 'toolProf', refKind: 'tool' },
  { path: 'languages', refKind: 'language' },
];

// Total XP needed to reach each level (index 0 = level 1), from the 2024 rules.
const XP_LEVEL_THRESHOLDS = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000,
  265000, 305000, 355000,
];

// Whether the ability groups have been built into the page (once per session).
let isSheetBuilt = false;

// ─── THE MODEL ───

// Everything the sheet adds to a character, with defaults. Read by
// `_normalizeCharacterMeta()` so a save missing any of them gains it on load.
function getDefaultSheetFields() {
  return {
    background: '',
    alignment: '',
    subclass: '',
    xp: 0,
    size: 'Medium',
    spellsEnabled: true, // whether the Spell Sheet view is offered at all — see spells.js
    ac: 10,
    speed: 30,
    hp: { current: 0, max: 0, temp: 0 },
    hitDice: { die: 'd8', max: 1, spent: 0 },
    deathSaves: { successes: 0, failures: 0 },
    inspiration: false,
    saveProf: {}, // { [abilityId]: true }
    skillProf: {}, // { [skillId]: 0 | 1 | 2 }
    armorTraining: { light: false, medium: false, heavy: false, shields: false },
    weaponProf: '',
    toolProf: '',
    languages: '',
    // The written sections — Markdown, rendered by sheet-prose.js; plain strings here.
    backstory: '',
    appearance: '',
    knownSpells: [], // ids picked from the Spell Sheet's Available Spells panel — see spells.js
    // Slots SPENT per spell level (index 0 = 1st), never slots left — see spells.js's casting.
    spellSlotsUsed: { slots: [], pact: [] },
    statuses: [], // ids from data/statuses.json the player has picked — see statuses.js
    // Picks made on feature cards, keyed by card key ('class:<id>' / 'species:<id>' / 'feat:<key>') — see feature-choices.js.
    featureChoices: {},
    // Feats added by hand, [{ key, id }]; feats a feature grants live in featureChoices — see feats.js.
    feats: [],
    // Item grants already given, { [effectKey]: true }, so one is never given twice — see effects.js.
    grantLedger: {},
  };
}

// Six scores, always. `strengthFallback` is the top-level `strength` field, so a
// save without `abilities` keeps the Strength its inventory was sized for
// instead of silently becoming a 10.
function normalizeAbilities(raw, strengthFallback) {
  const out = {};
  ABILITIES.forEach(a => {
    const v = parseInt(raw?.[a.id], 10);
    out[a.id] = Number.isFinite(v)
      ? _clampAbilityScore(v)
      : a.id === 'str'
        ? _clampAbilityScore(parseInt(strengthFallback, 10) || 10)
        : 10;
  });
  return out;
}

// 0 to 30. Zero is a real score (a creature drained to 0 Strength is
// incapacitated), so it is allowed rather than floored to 1.
function _clampAbilityScore(n) {
  return Math.max(0, Math.min(30, n));
}

function _getSkillsOfAbility(abilityId) {
  return SKILLS.filter(s => s.ability === abilityId);
}

// ─── DERIVATION ───

// The live character's score for one ability: the typed base plus what homebrew
// tags add (effects.js). The score box edits only the base.
function getAbilityScore(id) {
  return getEffectiveAbilityScore(state.character, id);
}

// The live character's modifier for one ability.
function getAbilityModifier(id) {
  return Math.floor((getAbilityScore(id) - 10) / 2);
}

// From the total level: +2 at level 1, stepping every four levels.
function getProficiencyBonus() {
  const level = Math.max(1, Math.min(20, parseInt(state.character.level, 10) || 1));
  return 2 + Math.floor((level - 1) / 4);
}

// A skill's proficiency level: PROF_NONE, PROF_PROFICIENT or PROF_EXPERTISE,
// the higher of the dot and what a tag grants.
function getSkillProficiency(skillId) {
  const typed = state.character.skillProf?.[skillId] ?? PROF_NONE;
  return Math.max(typed, getEffectProficiency(state.character, 'skill', skillId).level);
}

// Whether the character is proficient in an ability's saving throw, by the dot or a tag.
function hasSaveProficiency(abilityId) {
  return !!state.character.saveProf?.[abilityId] || getEffectProficiency(state.character, 'save', abilityId).level > 0;
}

// A skill's total modifier; takes the SKILLS entry, not its id.
function getSkillModifier(skill) {
  return getAbilityModifier(skill.ability) + getProficiencyBonus() * getSkillProficiency(skill.id);
}

// An ability's saving throw modifier.
function getSaveModifier(abilityId) {
  return getAbilityModifier(abilityId) + (hasSaveProficiency(abilityId) ? getProficiencyBonus() : 0);
}

function _getPassivePerception() {
  const base = 10 + getSkillModifier(SKILLS.find(s => s.id === 'perception'));
  return getStatBreakdown(state.character, 'passive-perception', base).total;
}

// The live character's initiative modifier.
function getInitiativeBonus() {
  return getStatBreakdown(state.character, 'initiative', getAbilityModifier('dex')).total;
}

function _formatModifier(n) {
  return (n >= 0 ? '+' : '-') + Math.abs(n);
}

// ─── BUILDING THE REPEATED PARTS ───
// The unique boxes are static markup in index.html. The six ability groups come
// from the ABILITIES and SKILLS tables, built once at boot and only written into
// afterwards, so an input never loses focus mid-keystroke.

function _buildCharacterSheet() {
  if (isSheetBuilt) return;
  isSheetBuilt = true;

  const abilBox = document.getElementById('sheet-abilities');
  ABILITIES.forEach(a => abilBox.appendChild(_buildAbilityGroup(a)));
  _buildEffectReadouts();

  // The section layout is put together once too (sheet-layout.js).
  ensureSheetLayout();
}

// A score, its save, and the skills that read off it.
function _buildAbilityGroup(a) {
  const group = document.createElement('section');
  group.className = 'ability-group';

  const name = document.createElement('h4');
  name.className = 'ability-name';
  name.textContent = a.label;

  // A button carrying `data-roll`, read by dice.js. The modifier is NOT stored
  // on the element — dice.js asks the sheet for it at the moment of the click.
  const mod = document.createElement('button');
  mod.type = 'button';
  mod.className = 'ability-mod';
  mod.id = `sheet-mod-${a.id}`;
  mod.dataset.roll = `ability:${a.id}`;
  mod.title = `Roll a ${a.label} check`;

  const score = document.createElement('input');
  score.type = 'number';
  score.className = 'ability-score';
  score.min = 0;
  score.max = 30;
  score.dataset.sheet = `abilities.${a.id}`;
  score.dataset.kind = 'int';
  score.setAttribute('aria-label', a.label + ' score');

  const scoreBox = document.createElement('label');
  scoreBox.className = 'ability-score-box';
  scoreBox.id = `sheet-score-box-${a.id}`;
  const scoreCap = document.createElement('span');
  scoreCap.textContent = 'Score';
  // The score with tags applied, shown only when it differs from the typed base.
  const total = document.createElement('span');
  total.className = 'ability-total hidden';
  total.id = `sheet-total-${a.id}`;
  scoreBox.append(scoreCap, score, total);

  const head = document.createElement('div');
  head.className = 'ability-head';
  head.append(mod, scoreBox);

  const rows = document.createElement('div');
  rows.className = 'prof-list';

  // The save leads the group and is bolded — it belongs to the ability itself.
  const save = _buildProfRow({
    dot: { path: `saveProf.${a.id}`, kind: 'bool' },
    label: 'Saving Throw',
    valueId: `sheet-save-${a.id}`,
    roll: `save:${a.id}`,
  });
  save.classList.add('save-row');
  rows.appendChild(save);

  _getSkillsOfAbility(a.id).forEach(s =>
    rows.appendChild(
      _buildProfRow({
        dot: { path: `skillProf.${s.id}`, kind: 'prof' },
        label: s.label,
        valueId: `sheet-skill-${s.id}`,
        roll: `skill:${s.id}`,
      }),
    ),
  );

  group.append(name, head, rows);
  return group;
}

// One row: "proficiency dot · name · derived modifier". The dot is a button (the
// skill version cycles three states). The name+value is a SECOND button — one
// changes what the character is proficient in, the other rolls it; a single
// button doing both could only guess which was meant.
function _buildProfRow({ dot, label, valueId, roll }) {
  const row = document.createElement('div');
  row.className = 'prof-row';

  const btn = document.createElement('button');
  btn.className = 'prof-dot';
  btn.dataset.sheet = dot.path;
  btn.dataset.kind = dot.kind;
  btn.type = 'button';

  const name = document.createElement('span');
  name.className = 'prof-name';
  name.textContent = label;

  const value = document.createElement('span');
  value.className = 'prof-value';
  value.id = valueId;

  const rollBtn = document.createElement('button');
  rollBtn.type = 'button';
  rollBtn.className = 'prof-roll';
  rollBtn.dataset.roll = roll;
  rollBtn.title = 'Roll ' + label;
  rollBtn.append(name, value);

  row.append(btn, rollBtn);
  return row;
}

// The spots that say what tags add: a total under each typed stat a `/stat`
// can change, and a granted list under each free-text proficiency field.
function _buildEffectReadouts() {
  SHEET_STAT_INPUTS.forEach(({ stat, path }) => {
    const input = document.querySelector(`#character-sheet [data-sheet="${path}"]`);
    if (!input) return;
    const total = document.createElement('span');
    total.className = 'stat-effect-total hidden';
    total.dataset.effectStat = stat;
    input.after(total);
  });
  SHEET_GRANTED_PROF_NOTES.forEach(({ path, refKind }) => {
    const field = document.querySelector(`#character-sheet [data-sheet="${path}"]`);
    if (!field) return;
    const note = document.createElement('span');
    note.className = 'sheet-granted-note hidden';
    note.dataset.grantedKind = refKind;
    field.after(note);
  });
}

// ─── RENDERING ───

// Writes current values into the sheet. Called from `syncCharacterViewUI()`,
// which also fires on every roster update, hence the focus guard: a sync
// mid-word must not reset the box.
function renderCharacterSheet() {
  _buildCharacterSheet();

  const c = state.character;
  const readOnly = isReadOnly();
  document.getElementById('character-sheet').classList.toggle('sheet-readonly', readOnly);

  // Every plain input, by the path it edits. NOT `[data-roll]` — rolling writes
  // nothing, so a read-only sheet still rolls (see dice.js).
  document.querySelectorAll('#character-sheet [data-sheet]').forEach(el => {
    const kind = el.dataset.kind;
    if (kind === 'bool' || kind === 'prof') {
      _renderProfDot(el, kind);
      el.disabled = readOnly;
      return;
    }
    el.disabled = readOnly;
    if (kind === 'check') {
      _renderSheetCheck(el, readOnly);
      return;
    }
    if (el === document.activeElement) return; // being typed into
    const v = readSheetPath(el.dataset.sheet);
    el.value = v === null || v === undefined ? '' : v;
  });

  // Derived: the numbers the rules work out for you.
  ABILITIES.forEach(a => {
    document.getElementById(`sheet-mod-${a.id}`).textContent = _formatModifier(getAbilityModifier(a.id));
    document.getElementById(`sheet-save-${a.id}`).textContent = _formatModifier(getSaveModifier(a.id));
  });
  SKILLS.forEach(s => {
    document.getElementById(`sheet-skill-${s.id}`).textContent = _formatModifier(getSkillModifier(s));
  });

  document.getElementById('sheet-prof-bonus').textContent = _formatModifier(getProficiencyBonus());
  document.getElementById('sheet-initiative').textContent = _formatModifier(getInitiativeBonus());
  document.getElementById('sheet-passive').textContent = _getPassivePerception();
  _renderEffectReadouts(c);

  // The identity block under the name — the readout of what the gear edits.
  _renderSheetIdentity(c);
  _renderXpBar(readOnly);

  // Nothing on someone else's sheet is editable, and a gear whose Save would
  // write to a character that is not yours is worse than no gear.
  document.getElementById('sheet-setup-btn').classList.toggle('hidden', readOnly);

  _renderDeathSaves(readOnly);
  renderStatuses(); // encumbrance among them, so it follows the inventory too

  // Species before classes: renderClassFeatures() applies unlocks from both
  // registries and wants the species section settled in the same pass.
  renderSpeciesTraits();
  renderClassFeatures();
  renderFeats();
  renderSheetProse();
}

// A row of facts (label above, value below) in the order the 2024 sheet prints
// them. Every fact is drawn whether set or not (em dash for a blank), so a
// missing one does not shuffle the rest along.
function _renderSheetIdentity(c) {
  const box = document.getElementById('sheet-identity');
  const entries = getClassEntries(c);

  // A class's own level is said only when multiclassed.
  const classes = entries
    .map(e => {
      const level = entries.length > 1 ? ` ${e.level}` : '';
      return e.subclass ? `${e.name}${level} (${e.subclass})` : `${e.name}${level}`;
    })
    .join(' / ');

  // The XP bar is static markup at the end of the row, so only the facts are
  // swapped out, and always in front of it.
  const xpBar = document.getElementById('sheet-xp-bar');
  box.querySelectorAll('.identity-fact:not(#sheet-xp-bar)').forEach(el => el.remove());
  [
    [entries.length > 1 ? 'Classes' : 'Class', classes],
    ['Species', c.race],
    ['Background', c.background],
    ['Alignment', c.alignment],
    ['Level', c.level],
  ].forEach(([label, value]) => box.insertBefore(_buildIdentityFact(label, value), xpBar));
}

function _buildIdentityFact(label, value) {
  const fact = document.createElement('div');
  fact.className = 'identity-fact';

  const key = document.createElement('span');
  key.className = 'identity-key';
  key.textContent = label;

  const val = document.createElement('span');
  val.className = 'identity-val' + (value ? '' : ' empty');
  val.textContent = value || '—';

  fact.append(key, val);
  return fact;
}

// ─── EXPERIENCE ───

// The live character's XP, never negative.
function _getXp() {
  return Math.max(0, parseInt(state.character.xp, 10) || 0);
}

// The character's level and its XP span: where it starts, and where the next
// level starts (null at level 20). Read off the level set in Character
// Setup, not worked out from the XP, since levelling up is the player's call.
function _getXpLevelSpan() {
  const level = Math.max(1, Math.min(20, parseInt(state.character.level, 10) || 1));
  return { level, from: XP_LEVEL_THRESHOLDS[level - 1], to: XP_LEVEL_THRESHOLDS[level] ?? null };
}

// Whether the campaign the live character plays in levels by milestone, which
// has no XP to track.
function _isMilestoneLevelling() {
  return getActiveCampaignSettings().progression.mode === 'milestone';
}

// Fills the bar from this level's threshold toward the next one, or hides it in
// a milestone campaign. Also keeps an open XP panel in step, since a synced
// edit from elsewhere can land while it is.
function _renderXpBar(readOnly) {
  const isMilestone = _isMilestoneLevelling();
  const bar = document.getElementById('sheet-xp-bar');
  bar.classList.toggle('hidden', isMilestone);
  const modal = document.getElementById('xp-modal');
  if (isMilestone) {
    if (!modal.classList.contains('hidden')) hideModal('xp-modal');
    return;
  }

  const xp = _getXp();
  const { from, to } = _getXpLevelSpan();
  const fill = to === null ? 1 : Math.max(0, Math.min(1, (xp - from) / (to - from)));
  const isReady = to !== null && xp >= to;

  bar.disabled = readOnly;
  bar.classList.toggle('ready', isReady);
  bar.title = readOnly ? '' : 'Edit experience points';
  bar.setAttribute(
    'aria-label',
    to === null ? `Experience: ${xp} XP, max level` : `Experience: ${xp} of ${to} XP to the next level`,
  );
  document.getElementById('sheet-xp-fill').style.width = fill * 100 + '%';
  document.getElementById('sheet-xp-current').textContent = xp.toLocaleString();
  document.getElementById('sheet-xp-next').textContent = to === null ? 'Max' : to.toLocaleString();

  if (modal.classList.contains('hidden')) return;
  if (readOnly) {
    hideModal('xp-modal');
    return;
  }
  _renderXpModal();
}

function _renderXpModal() {
  const xp = _getXp();
  const { level, to } = _getXpLevelSpan();
  const input = document.getElementById('xp-current-input');
  if (input !== document.activeElement) input.value = xp;

  let note = 'Max level reached.';
  if (to !== null)
    note =
      xp >= to
        ? `Enough XP for level ${level + 1}. Level up in Character Setup.`
        : `${(to - xp).toLocaleString()} XP to level ${level + 1}.`;
  document.getElementById('xp-modal-next').textContent = note;
}

function _openXpModal() {
  if (isReadOnly() || _isMilestoneLevelling()) return;
  document.getElementById('xp-delta-input').value = '';
  _renderXpModal();
  showModal('xp-modal');
  document.getElementById('xp-delta-input').focus();
}

function _setXp(value) {
  state.character.xp = Math.max(0, Math.round(value) || 0);
  commitSheetEdit('xp');
}

// Applies the add/subtract box; `sign` is 1 for Add, -1 for Subtract, so a
// negative number typed with Add subtracts too.
function _applyXpDelta(sign) {
  const deltaInput = document.getElementById('xp-delta-input');
  const delta = parseInt(deltaInput.value, 10);
  if (!Number.isFinite(delta) || delta === 0 || isReadOnly()) return;
  _setXp(_getXp() + sign * delta);
  deltaInput.value = '';
  deltaInput.focus();
}

// A dot shows the higher of what it holds and what a tag grants; a granted one
// is marked and names its source. Clicking still cycles only the typed value.
function _renderProfDot(el, kind) {
  const typed =
    kind === 'bool'
      ? readSheetPath(el.dataset.sheet)
        ? PROF_PROFICIENT
        : PROF_NONE
      : readSheetPath(el.dataset.sheet) || PROF_NONE;
  const [group, id] = el.dataset.sheet.split('.');
  const granted = getEffectProficiency(state.character, group === 'saveProf' ? 'save' : 'skill', id);
  const level = Math.max(typed, granted.level);
  el.dataset.level = level;
  el.classList.toggle('granted', granted.level > 0);
  const title = kind === 'bool' ? (level ? 'Proficient' : 'Not proficient') : PROF_TITLES[level];
  el.title = granted.level > 0 ? `${title} · from ${granted.labels.join(', ')}` : title;
}

// A checkbox; an armor training a tag grants is checked, locked, and says why.
function _renderSheetCheck(el, readOnly) {
  const [group, id] = el.dataset.sheet.split('.');
  const granted = group === 'armorTraining' ? getEffectProficiency(state.character, 'armor', id) : null;
  const isGranted = !!granted?.level;
  el.checked = isGranted || !!readSheetPath(el.dataset.sheet);
  el.disabled = readOnly || isGranted;
  const label = el.closest('label');
  if (label) label.title = isGranted ? `From ${granted.labels.join(', ')}` : '';
}

// The totals tags make of the scores and typed stats, each hidden when it adds
// nothing and listing every source on hover; then the granted proficiency lists.
function _renderEffectReadouts(c) {
  ABILITIES.forEach(a => {
    const breakdown = getStatBreakdown(c, a.id, c.abilities?.[a.id] ?? 10);
    const total = document.getElementById(`sheet-total-${a.id}`);
    total.textContent = `→ ${breakdown.total}`;
    total.classList.toggle('hidden', !breakdown.lines.length);
    document.getElementById(`sheet-score-box-${a.id}`).title = breakdown.lines.length
      ? [`Base ${breakdown.base}`, ...breakdown.lines].join('\n')
      : '';
  });

  document.querySelectorAll('#character-sheet [data-effect-stat]').forEach(el => {
    const path = SHEET_STAT_INPUTS.find(s => s.stat === el.dataset.effectStat).path;
    const breakdown = getStatBreakdown(c, el.dataset.effectStat, parseInt(readSheetPath(path), 10) || 0);
    el.textContent = `→ ${breakdown.total}`;
    el.title = [`Base ${breakdown.base}`, ...breakdown.lines].join('\n');
    el.classList.toggle('hidden', !breakdown.lines.length);
  });

  document.querySelectorAll('#character-sheet [data-granted-kind]').forEach(el => {
    const granted = getEffectProficiencies(c, el.dataset.grantedKind);
    el.textContent = granted.length ? `Also: ${granted.map(g => g.name).join(', ')}` : '';
    el.title = granted.map(g => `${g.name} · from ${g.labels.join(', ')}`).join('\n');
    el.classList.toggle('hidden', !granted.length);
  });
}

// Three pips a side, filled left to right.
function _renderDeathSaves(readOnly) {
  [
    ['successes', 'sheet-death-succ'],
    ['failures', 'sheet-death-fail'],
  ].forEach(([key, boxId]) => {
    const box = document.getElementById(boxId);
    const filled = state.character.deathSaves?.[key] ?? 0;
    box.innerHTML = '';
    for (let i = 1; i <= 3; i++) {
      const pip = document.createElement('button');
      pip.type = 'button';
      pip.className = 'death-pip' + (i <= filled ? ' filled' : '');
      pip.title = `${i} ${key}`;
      pip.disabled = readOnly;
      // Clicking the pip you are on clears back to it minus one.
      pip.addEventListener('click', () => {
        _setSheetPath(`deathSaves.${key}`, i === filled ? i - 1 : i);
        commitSheetEdit(`deathSaves.${key}`);
      });
      box.appendChild(pip);
    }
  });
}

// ─── EDITING ───

// Reads a dotted path (`hp.current`) off the live character; undefined if absent.
function readSheetPath(path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), state.character);
}

function _setSheetPath(path, value) {
  const parts = path.split('.');
  let obj = state.character;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof obj[parts[i]] !== 'object' || obj[parts[i]] === null) obj[parts[i]] = {};
    obj = obj[parts[i]];
  }
  obj[parts[parts.length - 1]] = value;
}

// One listener for the whole sheet (~80 boxes, all doing the same thing).
function _onSheetInput(e) {
  const el = e.target.closest('[data-sheet]');
  if (!el || isReadOnly()) return;
  const kind = el.dataset.kind;
  if (kind === 'bool' || kind === 'prof') return; // buttons, handled on click

  let value;
  if (kind === 'check') {
    value = el.checked;
  } else if (kind === 'int') {
    const n = parseInt(el.value, 10);
    value = Number.isFinite(n) ? n : 0;
    if (el.dataset.sheet.startsWith('abilities.')) value = _clampAbilityScore(value);
  } else {
    value = el.value;
  }
  _setSheetPath(el.dataset.sheet, value);
  commitSheetEdit(el.dataset.sheet);
}

// Both events, because a checkbox or select does not reliably report through
// 'input' everywhere; writing the same value twice costs nothing.
const sheetEl = document.getElementById('character-sheet');
sheetEl.addEventListener('input', _onSheetInput);
sheetEl.addEventListener('change', _onSheetInput);

sheetEl.addEventListener('click', e => {
  const el = e.target.closest('.prof-dot');
  if (!el || isReadOnly()) return;
  const kind = el.dataset.kind;
  const current = readSheetPath(el.dataset.sheet);
  // Saves are proficient or not; skills cycle through expertise.
  const next = kind === 'bool' ? !current : ((parseInt(current, 10) || 0) + 1) % 3;
  _setSheetPath(el.dataset.sheet, next);
  commitSheetEdit(el.dataset.sheet);
});

// The XP panel lives outside #character-sheet, so it is wired on its own.
document.getElementById('sheet-xp-bar').addEventListener('click', _openXpModal);
document.getElementById('xp-current-input').addEventListener('input', e => {
  if (isReadOnly()) return;
  const n = parseInt(e.target.value, 10);
  _setXp(Number.isFinite(n) ? n : 0);
});
// The typed value stays until blur, so a cleared box is not snapped to 0 mid-edit.
document.getElementById('xp-current-input').addEventListener('blur', e => {
  e.target.value = _getXp();
});
document.getElementById('xp-add-btn').addEventListener('click', () => _applyXpDelta(1));
document.getElementById('xp-subtract-btn').addEventListener('click', () => _applyXpDelta(-1));
document.getElementById('xp-modal').addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.id === 'xp-delta-input') {
    e.preventDefault();
    _applyXpDelta(1);
  } else if (e.key === 'Enter' && e.target.id === 'xp-current-input') hideModal('xp-modal');
});

// Runs everything that must follow a sheet edit to `path`. Strength is marked,
// not rebuilt: a score is typed a digit at a time, and rebuilding on each would
// empty the pack (grid.js's deferred resize). `updateWeightDisplay()` is
// unconditional because it also writes the header's name and Strength.
function commitSheetEdit(path) {
  if (path === 'abilities.str') {
    state.character.strength = state.character.abilities.str;
    markGridSizeDirty();
  }
  syncTagItemGrants(); // a pick, or a level reached, may be owed an item
  updateWeightDisplay();
  if (path === 'level' || path === 'name') syncCharacterViewUI();
  renderCharacterSheet(); // the derived numbers move with almost everything
  renderHomeScreen(); // a card may be showing the level or the name
  scheduleSaveAndSync();
}
