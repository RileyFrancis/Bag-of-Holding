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
// The homebrew preview passes `getChoice` and `readOnly` to picker against its
// own sample character; by default it is the live one.
function mountTagChoicePickers(
  desc,
  description,
  cardKey,
  { getChoice = key => getTagChoiceState(state.character, key), readOnly = isReadOnly() } = {},
) {
  const chips = desc.querySelectorAll('.tag-choice[data-tag-path]');
  if (!chips.length) return;
  const doc = getParsedTagDoc(description);
  chips.forEach(chip => {
    const node = doc.children[Number(chip.dataset.tagPath)];
    const key = `${cardKey}:${chip.dataset.tagPath}`;
    const choice = getChoice(key);
    // A half-built choice does nothing (effects.js), so it keeps its marked chip.
    if (!choice || node?.type !== 'tag' || node.name !== 'choice') return;
    chip.replaceWith(_buildTagChoicePicker(node, choice, readOnly, getChoice));
  });
}

function _buildTagChoicePicker(node, choice, readOnly, getChoice) {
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
    const nested = getChoice(`${choice.key}.${j}`);
    if (!nested) return;
    const box = _createChoiceSpan('tag-choice-nested');
    box.appendChild(_buildTagChoicePicker(option, nested, readOnly, getChoice));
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

// What clicking option `index` does to a choice: { picks, undone }, `undone`
// being the options leaving the set (whose grants must be taken back), or null
// when the click does nothing (a full set of several). `savedPicks` is what is
// stored now, which for a stale choice is every pick to drop. Shared with
// homebrew-preview.js.
function getNextTagChoicePicks(choice, savedPicks, index) {
  // A stale pick answered a different list, so it all goes before starting over.
  const undone =
    choice.status === 'stale' && Array.isArray(savedPicks) ? savedPicks.filter(j => Number.isInteger(j)) : [];
  let picks = choice.status === 'stale' ? [] : choice.picks.slice();

  if (picks.includes(index)) {
    picks = picks.filter(j => j !== index);
    undone.push(index);
  } else if (picks.length < choice.count) {
    picks.push(index);
  } else if (choice.count === 1) {
    undone.push(picks[0]);
    picks = [index];
  } else {
    return null;
  }
  return { picks: picks.sort((a, b) => a - b), undone };
}

// Picks or un-picks option `index` of the choice at `key`, undoing whatever an
// option leaving the set had granted, then commits.
function _toggleTagChoicePick(key, index) {
  const choice = getTagChoiceState(state.character, key);
  if (!choice || isReadOnly()) return;
  const next = getNextTagChoicePicks(choice, state.character.featureChoices?.[key]?.picks, index);
  if (!next) return;
  let touchesStrength = false;
  next.undone.forEach(j => {
    touchesStrength = undoTagGrantsUnder(`${key}.${j}`) || touchesStrength;
  });
  const { picks } = next;

  const choices = { ...(state.character.featureChoices ?? {}) };
  if (picks.length) choices[key] = { picks, fp: choice.fp };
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
