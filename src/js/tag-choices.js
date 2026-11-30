// =============================================================================
// TAG CHOICES — the picker a homebrew /choice becomes on an owned card
// =============================================================================
'use strict';

// markdown.js draws a `/choice` as a read-only chip marked with its path in the
// description; on a card the character owns, `mountTagChoicePickers()` swaps
// that chip for a row of option buttons. A pick is saved under the choice's key
// as { picks, fp } (see effects.js), and a picked option that is itself a
// `/choice` opens its own picker beneath. Everything here is spans, since the
// picker sits inside a paragraph of the description. Undoing a pick takes back
// what it granted (`undoTagGrantsUnder()`), items included.

// ─── DRAWING THE PICKER ───

// Swaps each top-level choice chip in a rendered description for its picker.
// `description` is the string `desc` was rendered from; `cardKey` the card's key.
function mountTagChoicePickers(desc, description, cardKey) {
  const chips = desc.querySelectorAll('.tag-choice[data-tag-path]');
  if (!chips.length) return;
  const doc = getParsedTagDoc(description);
  const readOnly = isReadOnly();
  chips.forEach(chip => {
    const node = doc.children[Number(chip.dataset.tagPath)];
    const key = `${cardKey}:${chip.dataset.tagPath}`;
    const choice = getTagChoiceState(state.character, key);
    // A half-built choice does nothing (effects.js), so it keeps its marked chip.
    if (!choice || node?.type !== 'tag' || node.name !== 'choice') return;
    chip.replaceWith(_buildTagChoicePicker(node, choice, readOnly));
  });
}

function _buildTagChoicePicker(node, choice, readOnly) {
  const picker = _createChoiceSpan('tag-choice-picker');
  picker.dataset.choiceKey = choice.key;
  picker.dataset.status = choice.status;

  const head = _createChoiceSpan('tag-choice-head');
  head.textContent = _getChoiceHeadText(choice);
  picker.appendChild(head);
  if (choice.status === 'stale') {
    const stale = _createChoiceSpan('tag-choice-stale');
    stale.textContent = 'The options changed. Choose again.';
    picker.appendChild(stale);
  }

  const options = node.fields.options.items;
  const isFull = choice.picks.length >= choice.count;
  const row = _createChoiceSpan('tag-choice-options');
  options.forEach((option, j) => {
    const isPicked = choice.picks.includes(j);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tag-choice-option';
    btn.dataset.index = j;
    btn.setAttribute('aria-pressed', String(isPicked));
    // One pick swaps on a click; with several, a full set must drop one first.
    btn.disabled = readOnly || (!isPicked && isFull && choice.count > 1);
    btn.title = isPicked ? 'Undo this pick' : '';
    btn.appendChild(buildTagChip(option));
    row.appendChild(btn);
  });
  picker.appendChild(row);

  // A picked option that is a choice of its own asks beneath.
  choice.picks.forEach(j => {
    const option = options[j];
    if (option.type !== 'tag' || option.name !== 'choice') return;
    const nested = getTagChoiceState(state.character, `${choice.key}.${j}`);
    if (!nested) return;
    const box = _createChoiceSpan('tag-choice-nested');
    box.appendChild(_buildTagChoicePicker(option, nested, readOnly));
    picker.appendChild(box);
  });
  return picker;
}

// "Choose 1", "Choose 2 (1 left)", "Chosen".
function _getChoiceHeadText(choice) {
  if (choice.status === 'made') return 'Chosen';
  const needed = Math.min(choice.count, choice.optionCount);
  const left = needed - choice.picks.length;
  return left < needed ? `Choose ${needed} (${left} left)` : `Choose ${needed}`;
}

function _createChoiceSpan(className) {
  const span = document.createElement('span');
  span.className = className;
  return span;
}

// ─── MAKING A PICK ───

// Picks or un-picks option `index` of the choice at `key`, undoing whatever an
// option leaving the set had granted, then commits.
function _toggleTagChoicePick(key, index) {
  const choice = getTagChoiceState(state.character, key);
  if (!choice || isReadOnly()) return;
  let touchesStrength = false;
  const undo = j => { touchesStrength = undoTagGrantsUnder(`${key}.${j}`) || touchesStrength; };

  // A stale pick answered a different list; what it granted goes before starting over.
  let picks = choice.picks.slice();
  if (choice.status === 'stale') {
    const old = state.character.featureChoices?.[key]?.picks;
    if (Array.isArray(old)) old.forEach(j => { if (Number.isInteger(j)) undo(j); });
    picks = [];
  }

  if (picks.includes(index)) {
    picks = picks.filter(j => j !== index);
    undo(index);
  } else if (picks.length < choice.count) {
    picks.push(index);
  } else if (choice.count === 1) {
    undo(picks[0]);
    picks = [index];
  } else {
    return;
  }

  const choices = { ...(state.character.featureChoices ?? {}) };
  if (picks.length) choices[key] = { picks: picks.sort((a, b) => a - b), fp: choice.fp };
  else delete choices[key];
  state.character.featureChoices = choices;
  commitSheetEdit(touchesStrength ? 'abilities.str' : 'featureChoices');
}

function _onTagChoiceClick(e) {
  const btn = e.target.closest('.tag-choice-option');
  if (!btn || btn.disabled || isReadOnly()) return;
  const picker = btn.closest('.tag-choice-picker');
  if (picker) _toggleTagChoicePick(picker.dataset.choiceKey, Number(btn.dataset.index));
}

['sheet-features', 'sheet-species-traits', 'sheet-feats'].forEach(id => {
  document.getElementById(id)?.addEventListener('click', _onTagChoiceClick);
});
