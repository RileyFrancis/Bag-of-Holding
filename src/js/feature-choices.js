// =============================================================================
// FEATURE CHOICES — the picks a class feature, species trait or feat asks for
// =============================================================================
'use strict';

// A feature asks for a pick in one of five ways:
//   - its data lists `options` (species traits whose prose names the choices);
//   - its description says "You gain one of the following options." followed by
//     paragraphs that open with a bold name (**Protector.**);
//   - it is an Ability Score Improvement (two +1s, or a feat instead);
//   - its description grants a feat ("You gain an Origin feat of your choice");
//   - it is a feat with an `abilityIncrease` (a +1 to one of its listed scores).
// The pick is saved in `character.featureChoices[cardKey]`: an option name,
// `{ abilities: [...] }` for an ASI or a feat's +1, or `{ feat: '<featId>' }` for
// a granted feat (`{ feat: true }` is an ASI traded for a feat not yet named).
// Feature cards draw the picker; pending-choices.js reminds the player until
// every one is made.

// "You gain one of the following options" and "Choose one of the following".
const CHOICE_TRIGGER_RE = /\b(?:gain|choose|pick|select|learn)\s+one\s+of\s+the\s+following\b/i;
// A choice made at the table each time (Channel Divinity, Starry Form) is not a pick to save.
const CHOICE_PER_USE_RE = /\b(?:each time|whenever|when you|choosing which)\b/i;
// An option paragraph opens with its bold name, optionally as a list item.
const CHOICE_OPTION_RE = /^\s*(?:[-*]\s+)?\*\*(.+?)\*\*/;
const ASI_FEATURE_RE = /^ability score improvement$/i;
const ASI_MAX_SCORE = 20; // an Ability Score Improvement never raises a score past this
// "You gain an Origin feat", "You take a Fighting Style feat", "a second Fighting Style feat".
const FEAT_GRANT_RE = /\b(?:gain|take)\b[^.]*?\b(origin|general|fighting style|epic boon) feat\b/i;
// "...an Epic Boon feat or another feat of your choice": the named category is only the suggestion.
const FEAT_GRANT_ANY_RE = /\banother feat of your choice\b/i;

// Parsed option names keyed by raw description; a feature's text never changes.
const choiceOptionCache = new Map();

// ─── READING A FEATURE'S CHOICE ───

// Whether a feature or feat is the Ability Score Improvement, matched by name.
function isAsiFeatureName(name) {
  return ASI_FEATURE_RE.test(String(name ?? '').trim());
}

// What a feature asks the player to pick: { kind: 'options', options },
// { kind: 'asi', allowsFeat }, { kind: 'feat', category, isAnyCategory } or
// { kind: 'increase', abilities, max }; null when it asks for nothing.
function getFeatureChoice(row) {
  const isAsi = isAsiFeatureName(row?.name);
  // A feat's prose is rules text, not a menu: "Choose one of the following
  // skills" is followed by the feat's next ***Benefit.***, not by options.
  if (row?.isFeat) {
    if (isAsi) return { kind: 'asi', allowsFeat: false };
    return row.abilityIncrease ? { kind: 'increase', ...row.abilityIncrease } : null;
  }
  if (row?.options?.length) return { kind: 'options', options: row.options };
  if (isAsi) return { kind: 'asi', allowsFeat: true };
  const grant = _getDescriptionFeatGrant(row?.description);
  if (grant) return grant;
  const options = _getDescriptionChoiceOptions(row?.description);
  return options.length >= 2 ? { kind: 'options', options } : null;
}

// The feat a description hands out, or null.
function _getDescriptionFeatGrant(description) {
  const text = String(description ?? '');
  const match = text.match(FEAT_GRANT_RE);
  if (!match) return null;
  return {
    kind: 'feat',
    category: match[1].toLowerCase().replace(/ /g, '-'), // 'fighting style' → 'fighting-style'
    isAnyCategory: FEAT_GRANT_ANY_RE.test(text),
  };
}

// Whether an owned feature lets the character take Fighting Style feats.
function hasFightingStyleFeature(character) {
  return getOwnedClassFeatureRows(character).some(row => {
    const choice = getFeatureChoice(row);
    return choice?.kind === 'feat' && choice.category === 'fighting-style';
  });
}

// The bold-named paragraphs that follow a "one of the following" sentence.
function _getDescriptionChoiceOptions(description) {
  const key = String(description ?? '');
  if (choiceOptionCache.has(key)) return choiceOptionCache.get(key);

  const blocks = key.split(/\n\s*\n/);
  const at = blocks.findIndex(b => CHOICE_TRIGGER_RE.test(b) && !CHOICE_PER_USE_RE.test(b));
  const options = [];
  if (at !== -1) {
    for (const block of blocks.slice(at + 1)) {
      const match = block.match(CHOICE_OPTION_RE);
      if (!match) break;
      options.push(match[1].trim().replace(/[.:]$/, ''));
    }
  }
  choiceOptionCache.set(key, options);
  return options;
}

function _getSavedFeatureChoice(character, key) {
  return character?.featureChoices?.[key];
}

// Whether the saved pick still answers this feature (an option renamed in the
// data no longer does).
function _isFeatureChoiceMade(choice, saved) {
  if (choice.kind === 'asi') {
    return Array.isArray(saved?.abilities) || saved?.feat === true || _isKnownFeatPick(saved);
  }
  if (choice.kind === 'feat') return _isKnownFeatPick(saved);
  if (choice.kind === 'increase') return Array.isArray(saved?.abilities) && saved.abilities.length > 0;
  return typeof saved === 'string' && choice.options.includes(saved);
}

function _isKnownFeatPick(saved) {
  return typeof saved?.feat === 'string' && !!findFeatById(saved.feat);
}

// Keys of every reached pick not yet made: feature, trait and feat cards by
// card key, then homebrew tag choices by their own key (effects.js).
function getPendingFeatureChoiceKeys(character) {
  const pending = [];
  const collect = (rows, scope) =>
    rows.forEach(row => {
      const choice = getFeatureChoice(row);
      if (!choice) return;
      const key = getFeatureCardKey(row, scope);
      if (!_isFeatureChoiceMade(choice, _getSavedFeatureChoice(character, key))) pending.push(key);
    });
  collect(getOwnedSpeciesTraitRows(character), 'species');
  collect(getOwnedClassFeatureRows(character), 'class');
  collect(getCharacterFeatRows(character), 'feat');
  pending.push(...getPendingTagChoiceKeys(character));
  return pending;
}

// Part of the feature sections' redraw signatures: a pick, or a change in who may pick.
function getFeatureChoicesSignature(character) {
  return JSON.stringify(character?.featureChoices ?? {}) + (isReadOnly() ? '·ro' : '');
}

// ─── THE PICKER ON A CARD ───

// The picker for a card, or null when the feature asks for nothing.
function buildFeatureChoiceBlock(row, key) {
  const choice = getFeatureChoice(row);
  if (!choice) return null;

  const block = document.createElement('div');
  block.className = 'feature-choice';
  block.dataset.choiceKey = key;
  const saved = _getSavedFeatureChoice(state.character, key);
  const readOnly = isReadOnly();

  // The feat picker reads what it may offer off the block (`_getFeatPickerScope()`).
  if (choice.kind === 'asi') {
    block.dataset.featAny = '1';
    block.dataset.featExcludeAsi = '1'; // the card's own +1s are already that feat
  } else if (choice.kind === 'feat') {
    block.dataset.featCategory = choice.category;
    if (choice.isAnyCategory) block.dataset.featAny = '1';
  }

  if (choice.kind === 'asi') _fillAsiChoice(block, choice, saved, readOnly);
  else if (choice.kind === 'feat') _fillFeatChoice(block, choice, saved, readOnly);
  else if (choice.kind === 'increase') _fillIncreaseChoice(block, choice, saved, readOnly);
  else _fillOptionChoice(block, choice.options, saved, readOnly);
  return block;
}

function _fillOptionChoice(block, options, saved, readOnly) {
  const isMade = options.includes(saved);
  block.appendChild(_createChoiceLabel(isMade ? 'Chosen' : 'Choose one'));

  const row = document.createElement('div');
  row.className = 'feature-choice-options';
  options.forEach(option => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'feature-choice-btn';
    btn.dataset.option = option;
    btn.textContent = option;
    btn.setAttribute('aria-pressed', String(option === saved));
    btn.disabled = readOnly;
    row.appendChild(btn);
  });
  block.appendChild(row);
}

function _fillAsiChoice(block, choice, saved, readOnly) {
  if (Array.isArray(saved?.abilities)) {
    _fillChosenRow(block, _getAsiSummary(saved.abilities), readOnly, 'Take these points back off and choose again');
    return;
  }
  if (_isKnownFeatPick(saved)) {
    _fillChosenRow(block, `Took ${findFeatById(saved.feat).name}`, readOnly, 'Remove this feat and choose again');
    return;
  }
  if (saved?.feat === true) {
    _fillChosenRow(
      block,
      'Took a feat instead',
      readOnly,
      'Clear this choice',
      _createChoiceButton('Choose which…', 'feature-choice-pick-feat', readOnly, 'Name the feat you took'),
    );
    return;
  }

  block.appendChild(_createChoiceLabel('Raise two scores by 1, or one score by 2'));
  const row = document.createElement('div');
  row.className = 'feature-choice-options';
  [0, 1].forEach(i => row.appendChild(_createAsiSelect(i, readOnly)));
  const apply = _createChoiceButton('Apply', 'feature-choice-apply', true, 'Pick two scores first');
  row.appendChild(apply);
  if (choice.allowsFeat) {
    row.appendChild(
      _createChoiceButton(
        'Take a feat instead…',
        'feature-choice-pick-feat',
        readOnly,
        'Choose a feat in place of the ability scores',
      ),
    );
  }
  block.appendChild(row);
}

function _fillFeatChoice(block, choice, saved, readOnly) {
  if (_isKnownFeatPick(saved)) {
    _fillChosenRow(
      block,
      findFeatById(saved.feat).name,
      readOnly,
      'Remove this feat',
      _createChoiceButton('Change…', 'feature-choice-pick-feat', readOnly, 'Choose a different feat'),
    );
    return;
  }
  const category = choice.isAnyCategory ? '' : `${getFeatCategoryLabel(choice.category)} `;
  block.appendChild(_createChoiceLabel(`Choose ${/^[aeiou]/i.test(category || 'feat') ? 'an' : 'a'} ${category}feat`));
  const row = document.createElement('div');
  row.className = 'feature-choice-options';
  row.appendChild(
    _createChoiceButton('Choose feat…', 'feature-choice-pick-feat', readOnly, 'Pick from the feats you qualify for'),
  );
  block.appendChild(row);
}

function _fillIncreaseChoice(block, choice, saved, readOnly) {
  if (Array.isArray(saved?.abilities) && saved.abilities.length) {
    _fillChosenRow(block, _getAsiSummary(saved.abilities), readOnly, 'Take this point back off and choose again');
    return;
  }
  block.appendChild(
    _createChoiceLabel(choice.abilities.length > 1 ? 'Increase one score by 1' : 'Increase this score by 1'),
  );
  const row = document.createElement('div');
  row.className = 'feature-choice-options';
  choice.abilities.forEach(id => {
    const ability = ABILITIES.find(a => a.id === id);
    const isAtMax = getAbilityScore(id) >= choice.max;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'feature-choice-btn feature-choice-ability';
    btn.dataset.ability = id;
    btn.dataset.max = choice.max;
    btn.textContent = `+1 ${ability?.label ?? id}`;
    btn.disabled = readOnly || isAtMax;
    if (isAtMax) btn.title = `${ability?.label ?? id} is already ${choice.max}`;
    row.appendChild(btn);
  });
  block.appendChild(row);
}

// "Chosen: <summary> [extra] [Undo]", the shape every made pick but an option takes.
function _fillChosenRow(block, summary, readOnly, undoTitle, extraBtn) {
  block.appendChild(_createChoiceLabel('Chosen'));
  const row = document.createElement('div');
  row.className = 'feature-choice-options';
  const text = document.createElement('span');
  text.className = 'feature-choice-summary';
  text.textContent = summary;
  row.appendChild(text);
  if (extraBtn) row.appendChild(extraBtn);
  row.appendChild(_createChoiceButton('Undo', 'feature-choice-undo', readOnly, undoTitle));
  block.appendChild(row);
}

function _createChoiceLabel(text) {
  const label = document.createElement('span');
  label.className = 'feature-choice-label';
  label.textContent = text;
  return label;
}

function _createChoiceButton(text, className, disabled, title) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `btn-sm ${className}`;
  btn.textContent = text;
  btn.disabled = disabled;
  if (title) btn.title = title;
  return btn;
}

function _createAsiSelect(index, readOnly) {
  const select = document.createElement('select');
  select.className = 'asi-pick';
  select.setAttribute('aria-label', index === 0 ? 'First +1' : 'Second +1');
  select.disabled = readOnly;
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = '+1 to…';
  select.appendChild(blank);
  ABILITIES.forEach(a => {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = a.label;
    select.appendChild(opt);
  });
  return select;
}

// "+2 Wisdom" or "+1 Strength, +1 Constitution".
function _getAsiSummary(picks) {
  const counts = new Map();
  picks.forEach(id => counts.set(id, (counts.get(id) ?? 0) + 1));
  return [...counts].map(([id, n]) => `+${n} ${ABILITIES.find(a => a.id === id)?.label ?? id}`).join(', ');
}

function _getAsiPicks(block) {
  return [...block.querySelectorAll('.asi-pick')].map(s => s.value);
}

// Why these picks cannot be applied, or '' when they can.
function _getAsiPickProblem(picks) {
  if (picks.some(p => !p)) return 'Pick two scores first';
  const over = ABILITIES.find(a => getAbilityScore(a.id) + picks.filter(p => p === a.id).length > ASI_MAX_SCORE);
  return over ? `${over.label} can't go above ${ASI_MAX_SCORE}` : '';
}

// ─── SAVING A PICK ───

// Writes (or with `value` null, clears) one pick and runs the sheet's usual commit.
function _writeFeatureChoice(key, value, touchesStrength) {
  const choices = { ...(state.character.featureChoices ?? {}) };
  if (value === null) delete choices[key];
  else choices[key] = value;
  state.character.featureChoices = choices;
  commitSheetEdit(touchesStrength ? 'abilities.str' : 'featureChoices');
}

// Adds `step` to each picked score; these picks are the only writer besides the score boxes.
function _shiftAbilityScores(picks, step) {
  const abilities = { ...state.character.abilities };
  picks.forEach(id => {
    abilities[id] = Math.max(0, Math.min(30, (abilities[id] ?? 10) + step));
  });
  state.character.abilities = abilities;
}

// Takes back everything a pick wrote, then drops it: its +1s, and for a granted
// feat that feat's own picks and what its tags granted. Does not commit;
// returns whether Strength moved.
function clearFeatureChoice(key) {
  const saved = _getSavedFeatureChoice(state.character, key);
  if (saved === undefined) return false;
  let touchesStrength = false;
  if (Array.isArray(saved?.abilities)) {
    _shiftAbilityScores(saved.abilities, -1);
    touchesStrength = saved.abilities.includes('str');
  }
  if (typeof saved?.feat === 'string') {
    touchesStrength = undoTagGrantsUnder(getFeatureCardKey({ id: key }, 'feat')) || touchesStrength;
  }
  const choices = { ...(state.character.featureChoices ?? {}) };
  delete choices[key];
  state.character.featureChoices = choices;
  return touchesStrength;
}

// What the feat picker opened from this block may offer.
function _getFeatPickerScope(block) {
  return {
    grantKey: block.dataset.choiceKey,
    category: block.dataset.featCategory || null,
    isAnyCategory: block.dataset.featAny === '1',
    isAsiExcluded: block.dataset.featExcludeAsi === '1',
  };
}

function _onFeatureChoiceClick(e) {
  const block = e.target.closest('.feature-choice');
  const btn = e.target.closest('button');
  if (!block || !btn || btn.disabled || isReadOnly()) return;
  const key = block.dataset.choiceKey;
  const saved = _getSavedFeatureChoice(state.character, key);

  // Before `.feature-choice-btn`, which the ability buttons also carry for their look.
  if (btn.classList.contains('feature-choice-ability')) {
    const id = btn.dataset.ability;
    if (getAbilityScore(id) >= Number(btn.dataset.max)) return;
    _shiftAbilityScores([id], 1);
    _writeFeatureChoice(key, { abilities: [id] }, id === 'str');
  } else if (btn.classList.contains('feature-choice-btn')) {
    // Pressing the chosen option again un-chooses it.
    _writeFeatureChoice(key, saved === btn.dataset.option ? null : btn.dataset.option, false);
  } else if (btn.classList.contains('feature-choice-apply')) {
    const picks = _getAsiPicks(block);
    if (_getAsiPickProblem(picks)) return;
    _shiftAbilityScores(picks, 1);
    _writeFeatureChoice(key, { abilities: picks }, picks.includes('str'));
  } else if (btn.classList.contains('feature-choice-pick-feat')) {
    openFeatPicker(_getFeatPickerScope(block));
  } else if (btn.classList.contains('feature-choice-undo')) {
    commitSheetEdit(clearFeatureChoice(key) ? 'abilities.str' : 'featureChoices');
  }
}

// Apply stays disabled, with the reason as its tooltip, until two valid scores are picked.
function _onAsiPickChange(e) {
  if (!e.target.classList.contains('asi-pick')) return;
  const block = e.target.closest('.feature-choice');
  const apply = block?.querySelector('.feature-choice-apply');
  if (!apply) return;
  const problem = _getAsiPickProblem(_getAsiPicks(block));
  apply.disabled = !!problem || isReadOnly();
  apply.title = problem || 'Add these to your ability scores';
}

['sheet-features', 'sheet-species-traits', 'sheet-feats'].forEach(id => {
  const box = document.getElementById(id);
  if (!box) return;
  box.addEventListener('click', _onFeatureChoiceClick);
  box.addEventListener('change', _onAsiPickChange);
});
