// =============================================================================
// TAG EDITOR CHIPS — a tag drawn as an editable chip: its fields, slots and lists
// =============================================================================
'use strict';

// Each chip in the tag editor is built here from its tree node, left to right:
// the tag's name, then one control per field in schema order.
//   number, enum, stat  real <input>/<select>s, edited in place
//   ref, effect         a slot: the value as a small chip, or ＋ to pick one
//   list                its items as chips, each with ✕, and ＋ to add another
// The node is the truth: a control writes into it and calls `ctx.onValue()`
// (a scalar typed; no redraw, so focus stays) or `ctx.onStructure(focusKey)`
// (anything else; the editor redraws the whole top-level chip and puts focus
// back on the control with that key). Keys are field paths from the top chip
// (`options.1.op`). Text comes from other players, so it is set with
// `textContent` only.

const TE_REMOVE_GLYPH = '✕';
const TE_ADD_GLYPH = '＋';

// ─── THE CHIP ───

// The editable element for one top-level node (tag, ref or invalid).
// `ctx` is { onValue, onStructure, onRemove, onExit, openSlotMenu }.
function buildEditorChip(node, ctx) {
  let chip;
  if (node.type === 'tag') {
    chip = _buildEditorTagChip(node, ctx, [], () => ctx.onRemove());
  } else if (node.type === 'ref') {
    chip = _buildEditorRefChip(node, () => ctx.onRemove(), 'x');
  } else {
    // Kept as its own text, so nothing the author wrote vanishes; "Show source" fixes it.
    chip = _createEditorSpan('te-chip te-invalid');
    chip.textContent = node.raw;
    chip.title = `Not a working tag: ${node.error}`;
  }
  chip.classList.add('te-top');
  chip.contentEditable = 'false';
  return chip;
}

function _buildEditorTagChip(node, ctx, path, onRemove) {
  const def = TAG_REGISTRY[node.name];
  const chip = _createEditorSpan(`te-chip te-tag te-tag-${node.name}`);
  chip.dataset.tag = node.name;

  const label = _createEditorSpan('te-chip-label');
  label.textContent = node.name;
  label.title = def.description;
  chip.appendChild(label);

  def.fields.forEach(field => {
    if (field.onlyFor && !field.onlyFor.includes(node.fields.what?.kind)) return;
    chip.appendChild(_buildEditorField(node, field, ctx, path.concat(field.name)));
  });

  chip.appendChild(
    _createEditorButton('te-remove', TE_REMOVE_GLYPH, `Remove this /${node.name}`, path.concat('x'), onRemove),
  );
  syncEditorChipProblems(chip, node);
  return chip;
}

// Marks a chip whose tag (or anything in it) has a problem, and says what on
// hover. The editor calls it after a field is typed into, which redraws nothing.
function syncEditorChipProblems(chip, node) {
  if (node.type !== 'tag') return;
  const problems = getTagProblems(node);
  chip.classList.toggle('te-has-problems', problems.length > 0);
  chip.title = problems.map(p => p.message).join('\n');
}

// A ref as a small chip with ✕; a missing one shows its id, struck through.
function _buildEditorRefChip(node, onRemove, focusPath) {
  const entry = resolveRef(node.kind, node.id);
  const chip = _createEditorSpan('te-chip te-ref' + (entry ? '' : ' missing'));
  chip.dataset.refKind = node.kind;
  const name = _createEditorSpan('te-ref-name');
  name.textContent = entry ? entry.name : node.id;
  chip.title = `${REF_KIND_SINGULAR[node.kind] ?? node.kind}${entry ? '' : ' · not found here'}`;
  chip.appendChild(name);
  chip.appendChild(_createEditorButton('te-remove', TE_REMOVE_GLYPH, 'Remove', focusPath, onRemove));
  return chip;
}

// ─── FIELDS ───

function _buildEditorField(node, field, ctx, path) {
  const value = node.fields[field.name];
  const type = field.type;
  let el;
  switch (type.kind) {
    case 'number':
      el = _buildEditorNumber(node, field, ctx, path);
      break;
    case 'enum':
      el = _buildEditorSelect(
        node,
        field,
        ctx,
        path,
        type.values.map(v => [v, v]),
      );
      break;
    case 'stat':
      el = _buildEditorSelect(
        node,
        field,
        ctx,
        path,
        TAG_STAT_TARGETS.map(t => [t.id, t.label]),
      );
      break;
    case 'list':
      el = _buildEditorList(node, field, ctx, path);
      break;
    default:
      el = _buildEditorSlot(node, field, ctx, path);
      break;
  }
  if (field.isRequired && value === undefined) el.classList.add('te-missing');
  return el;
}

function _buildEditorNumber(node, field, ctx, path) {
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'te-num';
  input.placeholder = field.name;
  input.title = field.isRequired ? field.name : `${field.name} (optional)`;
  input.setAttribute('aria-label', field.name);
  input.dataset.focusKey = path.join('.');
  if (field.type.min !== undefined) input.min = field.type.min;
  const value = node.fields[field.name];
  if (value?.type === 'number') input.value = value.value;
  else if (value) input.value = serializeTagNode(value);

  input.addEventListener('input', () => {
    const n = parseInt(input.value, 10);
    if (Number.isFinite(n)) node.fields[field.name] = { type: 'number', value: n };
    else delete node.fields[field.name];
    input.classList.toggle('te-missing', field.isRequired && !Number.isFinite(n));
    ctx.onValue();
  });
  // Enter is "done with this tag": back to the prose just after it.
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    ctx.onExit();
  });
  return input;
}

// A dropdown; an optional field, or a required one not yet set, gets a blank first entry.
function _buildEditorSelect(node, field, ctx, path, options) {
  const select = document.createElement('select');
  select.className = 'te-select';
  select.title = field.name;
  select.setAttribute('aria-label', field.name);
  select.dataset.focusKey = path.join('.');
  const current = node.fields[field.name]?.value;
  const known = options.some(([v]) => v === current);
  if (!field.isRequired || !known) select.appendChild(_createEditorOption('', `${field.name}…`));
  // A value the list doesn't have (typed by hand) stays shown rather than silently changing.
  if (current !== undefined && !known) select.appendChild(_createEditorOption(String(current), String(current)));
  options.forEach(([value, text]) => select.appendChild(_createEditorOption(value, text)));
  select.value = current === undefined ? '' : String(current);

  select.addEventListener('change', () => {
    if (select.value === '') delete node.fields[field.name];
    else node.fields[field.name] = { type: 'word', value: select.value };
    ctx.onStructure(path.join('.'));
  });
  return select;
}

function _createEditorOption(value, text) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = text;
  return option;
}

// One value that is a ref or a tag: shown as its chip, or ＋ to pick one.
function _buildEditorSlot(node, field, ctx, path) {
  const box = _createEditorSpan('te-slot');
  const value = node.fields[field.name];
  const set = picked => {
    node.fields[field.name] = picked;
    if (field.name === 'what') _dropInapplicableFields(node);
    ctx.onStructure(path.join('.'));
  };
  const clear = () => {
    delete node.fields[field.name];
    if (field.name === 'what') _dropInapplicableFields(node);
    ctx.onStructure(path.concat('+').join('.'));
  };

  if (value?.type === 'ref') box.appendChild(_buildEditorRefChip(value, clear, path.concat('x').join('.')));
  else if (value?.type === 'tag') box.appendChild(_buildEditorTagChip(value, ctx, path, clear));
  else if (value) box.appendChild(_buildEditorInvalidValue(value, clear, path));
  else {
    box.appendChild(
      _createEditorButton(
        'te-add',
        `${TE_ADD_GLYPH} ${field.name}`,
        `Choose the ${field.name}`,
        path.concat('+'),
        btn => ctx.openSlotMenu(btn, field.type, set),
      ),
    );
  }
  return box;
}

// A value of the wrong kind for its field (written by hand): its text, and ✕.
function _buildEditorInvalidValue(value, onRemove, path) {
  const chip = _createEditorSpan('te-chip te-invalid');
  chip.textContent = serializeTagNode(value);
  chip.appendChild(_createEditorButton('te-remove', TE_REMOVE_GLYPH, 'Remove', path.concat('x'), onRemove));
  return chip;
}

// A list field: each item as a chip with ✕, then ＋ to add another.
function _buildEditorList(node, field, ctx, path) {
  const box = _createEditorSpan('te-list');
  if (node.fields[field.name]?.type !== 'list') node.fields[field.name] = { type: 'list', items: [] };
  const items = node.fields[field.name].items;

  items.forEach((item, i) => {
    const itemPath = path.concat(i);
    // Focus lands on the item that took its place, or on ＋ when it was the last.
    const remove = () => {
      items.splice(i, 1);
      ctx.onStructure((i < items.length ? itemPath : path.concat('+')).join('.'));
    };
    if (item.type === 'tag') box.appendChild(_buildEditorTagChip(item, ctx, itemPath, remove));
    else if (item.type === 'ref') box.appendChild(_buildEditorRefChip(item, remove, itemPath.concat('x').join('.')));
    else box.appendChild(_buildEditorInvalidValue(item, remove, itemPath));
  });

  box.appendChild(
    _createEditorButton('te-add', TE_ADD_GLYPH, `Add to ${field.name}`, path.concat('+'), btn =>
      ctx.openSlotMenu(btn, field.type, picked => {
        items.push(picked);
        ctx.onStructure(path.concat(items.length - 1).join('.'));
      }),
    ),
  );
  return box;
}

// After `what` changes kind, drops fields that only apply to another kind
// (a spell's `prepared` once it grants an item).
function _dropInapplicableFields(node) {
  const kind = node.fields.what?.kind;
  TAG_REGISTRY[node.name].fields.forEach(f => {
    if (f.onlyFor && !f.onlyFor.includes(kind)) delete node.fields[f.name];
  });
}

// ─── SMALL PARTS ───

function _createEditorSpan(className) {
  const span = document.createElement('span');
  span.className = className;
  return span;
}

// A button inside a chip. `onPress(btn)` runs on click, and on Enter or Space.
function _createEditorButton(className, text, title, path, onPress) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  btn.title = title;
  btn.setAttribute('aria-label', title);
  btn.dataset.focusKey = Array.isArray(path) ? path.join('.') : path;
  btn.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    onPress(btn);
  });
  return btn;
}

// Focuses the control under `key` in a redrawn chip: that exact control, else
// the first one inside the item or field the key names, else the chip itself.
function focusEditorChipControl(chip, key) {
  const all = [...chip.querySelectorAll('[data-focus-key]')];
  const target =
    all.find(el => el.dataset.focusKey === key) ??
    all.find(el => el.dataset.focusKey.startsWith(key + '.') && !el.classList.contains('te-remove')) ??
    all.find(el => !el.classList.contains('te-remove'));
  target?.focus();
  // A number already filled in is selected, so typing replaces it.
  if (target?.tagName === 'INPUT') target.select();
  return !!target;
}
