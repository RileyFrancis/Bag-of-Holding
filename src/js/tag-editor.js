// =============================================================================
// TAG EDITOR — prose with tag chips in it, for every homebrew Markdown field
// =============================================================================
'use strict';

// A `contenteditable` surface holding prose text nodes and atomic chips
// (`contenteditable="false"`, built by tag-editor-chips.js). No dependencies.
//   - The saved value is always `serializeTagTree()` of what is on the surface,
//     read back from the DOM after every change, so the editor can never save a
//     string the parser won't read back. Text nodes hold plain prose (newlines
//     as "\n", shown by `white-space: pre-wrap`); each chip maps to its tree node.
//   - Typing `/` or `@` at the start of a word opens the menu (tag-menu.js); the
//     typed text is its query, and a pick replaces it with a chip.
//   - Backspace next to a chip selects it, and a second press deletes it.
//   - The browser's own undo breaks once code touches the DOM, so the editor
//     keeps its own stack of { value, caret } snapshots, typing coalesced.
//   - Paste is plain text, parsed, so tag syntax copied from elsewhere comes back
//     as chips; copy writes the syntax. "Show source" swaps in a textarea.
// The caret is saved as a linear offset: one per character, one per chip.

const TE_TYPING_COALESCE_MS = 1000; // keystrokes closer than this are one undo step
const TE_HISTORY_LIMIT = 200;
const TE_LINE_HEIGHT_EM = 1.5; // matches tag-editor.css, for the `rows` height

// ─── CREATING ONE ───

// A tag editor: { el, getValue(), setValue(value), focus() }. `onChange(value)`
// runs after every edit.
function createTagEditor({ value = '', placeholder = '', rows = 3, onChange = () => {} } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'tag-editor';

  const surface = document.createElement('div');
  surface.className = 'te-surface';
  surface.contentEditable = 'true';
  surface.spellcheck = true;
  surface.setAttribute('role', 'textbox');
  surface.setAttribute('aria-multiline', 'true');
  surface.dataset.placeholder = placeholder;
  surface.style.minHeight = `${rows * TE_LINE_HEIGHT_EM + 0.6}em`;

  const source = document.createElement('textarea');
  source.className = 'te-source hidden';
  source.rows = Math.max(rows, 3);
  source.spellcheck = false;
  source.setAttribute('aria-label', 'Tag source');

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'te-source-toggle';
  toggle.textContent = 'Show source';
  toggle.title = 'Edit the raw tag syntax';

  wrap.append(surface, source, toggle);

  const ed = {
    wrap,
    surface,
    source,
    toggle,
    onChange,
    value: '',
    nodes: new Map(),
    nextChipId: 1,
    history: [],
    historyAt: -1,
    lastKind: null,
    lastAt: 0,
    trigger: null,
    isSource: false,
  };
  _wireTagEditor(ed);
  _setTagEditorValue(ed, value);

  return {
    el: wrap,
    getValue: () => ed.value,
    setValue: v => _setTagEditorValue(ed, v),
    focus: () => (ed.isSource ? source : surface).focus(),
  };
}

// Replaces the content wholesale and starts a fresh undo history.
function _setTagEditorValue(ed, value) {
  ed.value = String(value ?? '');
  _renderTagEditorSurface(ed, ed.value, null);
  ed.history = [{ value: ed.value, caret: 0 }];
  ed.historyAt = 0;
  ed.lastKind = null;
  if (ed.isSource) ed.source.value = ed.value;
}

// ─── THE SURFACE ⇄ THE STRING ───

// Draws `value` onto the surface; puts the caret at `caret` when given.
function _renderTagEditorSurface(ed, value, caret) {
  const { surface } = ed;
  surface.textContent = '';
  ed.nodes.clear();
  parseTagString(value).children.forEach(node => {
    surface.appendChild(node.type === 'text' ? document.createTextNode(node.text) : _createTopChip(ed, node));
  });
  _ensureTagEditorEnd(ed);
  surface.classList.toggle('te-empty', value === '');
  if (caret !== null && caret !== undefined) _setTagEditorCaret(ed, caret);
}

// A trailing <br> keeps a last empty line (pre-wrap shows no line after a final
// "\n") and gives the caret somewhere to stand after a closing chip.
function _ensureTagEditorEnd(ed) {
  let end = ed.surface.querySelector(':scope > br.te-end');
  if (!end) {
    end = document.createElement('br');
    end.className = 'te-end';
  }
  ed.surface.appendChild(end);
}

// The doc tree for everything inside `container` (the surface, or a copied
// fragment of it). Chips come back as their nodes; stray <br>s and blocks the
// browser slipped in read as newlines.
function _readTagEditorDoc(ed, container) {
  const children = [];
  let text = '';
  const flush = () => {
    if (text) children.push({ type: 'text', text });
    text = '';
  };
  const visit = node => {
    if (node.nodeType === Node.TEXT_NODE) {
      text += node.nodeValue;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const chipNode = node.dataset?.chipId ? ed.nodes.get(Number(node.dataset.chipId)) : null;
    if (chipNode) {
      flush();
      children.push(chipNode);
      return;
    }
    if (node.nodeName === 'BR') {
      if (!node.classList.contains('te-end')) text += '\n';
      return;
    }
    const isBlock = node.nodeName === 'DIV' || node.nodeName === 'P';
    if (isBlock && text && !text.endsWith('\n')) text += '\n';
    node.childNodes.forEach(visit);
  };
  container.childNodes.forEach(visit);
  flush();
  return { type: 'doc', children };
}

// Whether the surface holds only text, top-level chips and the end marker.
function _isTagEditorSurfaceClean(ed) {
  return [...ed.surface.childNodes].every(
    n => n.nodeType === Node.TEXT_NODE || n.classList?.contains('te-top') || n.classList?.contains('te-end'),
  );
}

// Re-reads the surface after an edit: saves, records an undo step of `kind`
// ('typing' coalesces), and tells the owner. Anything the browser slipped in
// (a <div> from a stray Enter) is redrawn away.
function _commitTagEditor(ed, kind) {
  const value = serializeTagTree(_readTagEditorDoc(ed, ed.surface));
  if (!_isTagEditorSurfaceClean(ed)) _renderTagEditorSurface(ed, value, _getTagEditorCaret(ed));
  else _ensureTagEditorEnd(ed);
  ed.surface.classList.toggle('te-empty', value === '');
  if (value === ed.value) return;
  ed.value = value;
  _pushTagEditorHistory(ed, kind);
  ed.onChange(value);
}

// ─── CHIPS ON THE SURFACE ───

// The element for one top-level node, wired back to this editor.
function _createTopChip(ed, node) {
  const id = ed.nextChipId++;
  ed.nodes.set(id, node);
  const holder = { el: null };
  const ctx = {
    onValue: () => {
      syncEditorChipProblems(holder.el, node);
      _commitTagEditor(ed, 'field');
    },
    onStructure: focusKey => {
      const next = buildEditorChip(node, ctx);
      next.dataset.chipId = id;
      holder.el.replaceWith(next);
      holder.el = next;
      _commitTagEditor(ed, 'structure');
      focusEditorChipControl(next, focusKey);
    },
    onRemove: () => {
      const caret = _getTagEditorOffsetOf(ed, holder.el);
      holder.el.remove();
      ed.nodes.delete(id);
      _commitTagEditor(ed, 'structure');
      ed.surface.focus();
      _setTagEditorCaret(ed, caret);
    },
    onExit: () => {
      ed.surface.focus();
      _setTagEditorCaret(ed, _getTagEditorOffsetOf(ed, holder.el) + 1);
    },
    openSlotMenu: (btn, type, set) =>
      openTagMenu({
        mode: 'slot',
        anchorRect: btn.getBoundingClientRect(),
        accepts: {
          tagType: getTagNamesAcceptedBy(type).length ? type : false,
          refKinds: getRefKindsAcceptedBy(type),
        },
        onPick: set,
        onClose: wasPicked => {
          if (!wasPicked && btn.isConnected) btn.focus();
        },
      }),
  };
  holder.el = buildEditorChip(node, ctx);
  holder.el.dataset.chipId = id;
  return holder.el;
}

// Puts a chip for `node` where the caret is (replacing any selection), with the
// caret after it, and focuses its first field when it has any.
function _insertTagEditorChip(ed, node, range) {
  range.deleteContents();
  const chip = _createTopChip(ed, node);
  range.insertNode(chip);
  _commitTagEditor(ed, 'structure');
  ed.surface.focus();
  _setTagEditorCaret(ed, _getTagEditorOffsetOf(ed, chip) + 1);
  if (node.type === 'tag') focusEditorChipControl(chip, '');
}

// ─── THE CARET ───

// The caret as a linear offset into the surface, or the end when it is elsewhere.
function _getTagEditorCaret(ed) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !ed.surface.contains(sel.anchorNode)) return _getTagEditorLength(ed);
  const { anchorNode, anchorOffset } = sel;
  let offset = 0;
  for (const child of ed.surface.childNodes) {
    if (child === anchorNode) return offset + anchorOffset;
    if (anchorNode === ed.surface && child === ed.surface.childNodes[anchorOffset]) return offset;
    if (child.contains?.(anchorNode)) return offset + _getTagEditorNodeLength(child); // inside a chip: after it
    offset += _getTagEditorNodeLength(child);
  }
  return offset;
}

function _getTagEditorNodeLength(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue.length;
  if (node.classList?.contains('te-end')) return 0;
  return 1; // a chip, or a stray <br>
}

function _getTagEditorLength(ed) {
  return [...ed.surface.childNodes].reduce((sum, n) => sum + _getTagEditorNodeLength(n), 0);
}

// The offset just before a top-level node.
function _getTagEditorOffsetOf(ed, target) {
  let offset = 0;
  for (const child of ed.surface.childNodes) {
    if (child === target) return offset;
    offset += _getTagEditorNodeLength(child);
  }
  return offset;
}

// Places the caret at a linear offset (clamped to the content).
function _setTagEditorCaret(ed, offset) {
  const range = document.createRange();
  let left = Math.max(0, offset);
  let placed = false;
  for (const child of ed.surface.childNodes) {
    if (child.nodeType === Node.TEXT_NODE && left <= child.nodeValue.length) {
      range.setStart(child, left);
      placed = true;
      break;
    }
    if (child.nodeType !== Node.TEXT_NODE && left === 0) {
      range.setStartBefore(child);
      placed = true;
      break;
    }
    left -= _getTagEditorNodeLength(child);
  }
  if (!placed) range.setStartBefore(ed.surface.querySelector(':scope > br.te-end') ?? ed.surface.lastChild);
  range.collapse(true);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// The caret's on-screen box, for placing the menu.
function _getTagEditorCaretRect(ed) {
  const sel = window.getSelection();
  const rect = sel.rangeCount ? sel.getRangeAt(0).getClientRects()[0] : null;
  return rect ?? ed.surface.getBoundingClientRect();
}

// The top-level chip right before (dir -1) or after (dir 1) a collapsed caret, or null.
function _getTagEditorAdjacentChip(ed, dir) {
  const sel = window.getSelection();
  if (!sel.isCollapsed || !sel.rangeCount) return null;
  let node = sel.anchorNode;
  const offset = sel.anchorOffset;
  let sibling;
  if (node === ed.surface) {
    sibling = ed.surface.childNodes[dir < 0 ? offset - 1 : offset];
  } else if (node.nodeType === Node.TEXT_NODE && node.parentNode === ed.surface) {
    if (dir < 0 && offset > 0) return null;
    if (dir > 0 && offset < node.nodeValue.length) return null;
    sibling = dir < 0 ? node.previousSibling : node.nextSibling;
  } else {
    return null;
  }
  // Empty text nodes left by edits stand between nothing.
  while (sibling && sibling.nodeType === Node.TEXT_NODE && !sibling.nodeValue) {
    sibling = dir < 0 ? sibling.previousSibling : sibling.nextSibling;
  }
  return sibling?.classList?.contains('te-top') ? sibling : null;
}

function _clearTagEditorChipSelection(ed) {
  ed.surface.querySelectorAll(':scope > .te-selected').forEach(el => el.classList.remove('te-selected'));
}

// ─── TYPING ───

// Inserts plain text at the caret, replacing any selection.
function _insertTagEditorText(ed, text) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  const caret = _getTagEditorCaret(ed);
  ed.surface.normalize();
  _setTagEditorCaret(ed, caret);
}

// Inserts parsed text (prose and chips) at the caret: the paste path.
function _insertTagEditorParsed(ed, text) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const fragment = document.createDocumentFragment();
  let length = 0;
  parseTagString(text.replace(/\r\n?/g, '\n')).children.forEach(node => {
    if (node.type === 'text') {
      fragment.appendChild(document.createTextNode(node.text));
      length += node.text.length;
    } else {
      fragment.appendChild(_createTopChip(ed, node));
      length += 1;
    }
  });
  const caret = _getTagEditorCaret(ed) + length;
  range.insertNode(fragment);
  ed.surface.normalize();
  _commitTagEditor(ed, 'structure');
  _setTagEditorCaret(ed, caret);
}

// After a character goes in: opens the menu on a `/` or `@` that starts a word,
// or feeds an open one the text typed since, closing it once that stops making sense.
function _syncTagEditorTrigger(ed, e) {
  const sel = window.getSelection();
  const node = sel.anchorNode;
  const offset = sel.anchorOffset;

  // Only at a word start, so "and/or" and "me@home" stay prose. Text nodes are
  // kept merged, so one starting here follows a chip or the very start.
  if (e.inputType === 'insertText' && (e.data === '/' || e.data === '@') && node?.nodeType === Node.TEXT_NODE) {
    const isWordStart = offset === 1 || /\s/.test(node.nodeValue[offset - 2]);
    if (isWordStart) {
      _openTagEditorMenu(ed, node, offset - 1, e.data);
      return;
    }
  }
  if (!ed.trigger) return;
  const { node: tNode, offset: tOffset, char } = ed.trigger;
  if (node !== tNode || offset <= tOffset || tNode.nodeValue[tOffset] !== char) {
    closeTagMenu();
    return;
  }
  const query = tNode.nodeValue.slice(tOffset, offset);
  const matches = setTagMenuQuery(query);
  if (!matches && /\s$/.test(query)) closeTagMenu();
}

// The trigger is captured for the pick, since closing the menu (which a pick
// does first) clears `ed.trigger`.
function _openTagEditorMenu(ed, node, offset, char) {
  const trigger = { node, offset, char };
  ed.trigger = trigger;
  openTagMenu({
    mode: 'prose',
    anchorRect: _getTagEditorCaretRect(ed),
    query: char,
    accepts:
      char === '/' ? { tagType: null, refKinds: [] } : { tagType: false, refKinds: TAG_REF_KINDS.map(k => k.id) },
    onPick: picked => _replaceTagEditorTrigger(ed, trigger, picked),
    onClose: () => {
      ed.trigger = null;
    },
  });
}

// Swaps the `/query` or `@query` the menu was opened on for the picked chip.
function _replaceTagEditorTrigger(ed, trigger, picked) {
  const sel = window.getSelection();
  if (!trigger.node.isConnected) return;
  const end = sel.anchorNode === trigger.node ? sel.anchorOffset : trigger.offset + 1;
  const range = document.createRange();
  range.setStart(trigger.node, trigger.offset);
  range.setEnd(trigger.node, Math.max(end, trigger.offset + 1));
  _insertTagEditorChip(ed, picked, range);
}

// ─── UNDO ───

function _pushTagEditorHistory(ed, kind) {
  const now = Date.now();
  const entry = { value: ed.value, caret: _getTagEditorCaret(ed) };
  const isCoalesced = kind === ed.lastKind && kind !== 'structure' && now - ed.lastAt < TE_TYPING_COALESCE_MS;
  ed.history.length = ed.historyAt + 1; // a new edit drops anything redo could bring back
  if (isCoalesced && ed.historyAt > 0) ed.history[ed.historyAt] = entry;
  else ed.history.push(entry);
  if (ed.history.length > TE_HISTORY_LIMIT) ed.history.shift();
  ed.historyAt = ed.history.length - 1;
  ed.lastKind = kind;
  ed.lastAt = now;
}

// Steps the history by `step` (-1 undo, 1 redo) and redraws.
function _stepTagEditorHistory(ed, step) {
  const at = ed.historyAt + step;
  if (at < 0 || at >= ed.history.length) return;
  ed.historyAt = at;
  ed.lastKind = null; // the next keystroke starts a fresh step
  const { value, caret } = ed.history[at];
  ed.value = value;
  closeTagMenu();
  _renderTagEditorSurface(ed, value, caret);
  ed.onChange(value);
}

// ─── SHOW SOURCE ───

function _setTagEditorSourceMode(ed, isSource) {
  ed.isSource = isSource;
  ed.surface.classList.toggle('hidden', isSource);
  ed.source.classList.toggle('hidden', !isSource);
  ed.toggle.textContent = isSource ? 'Show chips' : 'Show source';
  ed.toggle.title = isSource ? 'Back to the chip editor' : 'Edit the raw tag syntax';
  closeTagMenu();
  if (isSource) {
    ed.source.value = ed.value;
    ed.source.focus();
  } else {
    _renderTagEditorSurface(ed, ed.value, null);
    ed.surface.focus();
  }
}

// ─── WIRING ───

function _wireTagEditor(ed) {
  const { surface, source, toggle } = ed;
  // Events from a chip's own inputs bubble up here; only the prose's are ours.
  const isOwn = e => e.target === surface;

  surface.addEventListener('keydown', e => {
    if (!isOwn(e) || e.isComposing) return;
    if (ed.trigger && handleTagMenuKey(e)) {
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
      e.preventDefault();
      _stepTagEditorHistory(ed, e.key === 'y' || e.shiftKey ? 1 : -1);
      return;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !mod) {
      const chip = _getTagEditorAdjacentChip(ed, e.key === 'Backspace' ? -1 : 1);
      if (chip) {
        e.preventDefault();
        if (chip.classList.contains('te-selected')) {
          const caret = _getTagEditorOffsetOf(ed, chip);
          chip.remove();
          _commitTagEditor(ed, 'structure');
          _setTagEditorCaret(ed, caret);
        } else {
          _clearTagEditorChipSelection(ed);
          chip.classList.add('te-selected');
        }
        return;
      }
    }
    _clearTagEditorChipSelection(ed);
  });

  surface.addEventListener('beforeinput', e => {
    if (!isOwn(e)) return;
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
      e.preventDefault();
      closeTagMenu();
      _insertTagEditorText(ed, '\n');
      _commitTagEditor(ed, 'typing');
    } else if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
      e.preventDefault();
      _stepTagEditorHistory(ed, e.inputType === 'historyUndo' ? -1 : 1);
    } else if (e.inputType.startsWith('format')) {
      e.preventDefault(); // Ctrl+B and friends: the value is Markdown, not markup
    }
  });

  surface.addEventListener('input', e => {
    if (!isOwn(e)) return;
    _syncTagEditorTrigger(ed, e);
    _commitTagEditor(ed, 'typing');
  });

  surface.addEventListener('paste', e => {
    if (!isOwn(e)) return;
    e.preventDefault();
    closeTagMenu();
    _insertTagEditorParsed(ed, e.clipboardData.getData('text/plain'));
  });
  // Copy and cut carry the tag syntax, not the chips' display text.
  ['copy', 'cut'].forEach(type =>
    surface.addEventListener(type, e => {
      const sel = window.getSelection();
      if (!isOwn(e) || sel.isCollapsed || !sel.rangeCount) return;
      e.preventDefault();
      const range = sel.getRangeAt(0);
      e.clipboardData.setData('text/plain', serializeTagTree(_readTagEditorDoc(ed, range.cloneContents())));
      if (type === 'cut') {
        range.deleteContents();
        _commitTagEditor(ed, 'structure');
      }
    }),
  );
  surface.addEventListener('drop', e => e.preventDefault()); // dragged markup would bypass the parser
  surface.addEventListener('mousedown', () => _clearTagEditorChipSelection(ed));

  source.addEventListener('input', () => {
    ed.value = source.value;
    _pushTagEditorHistory(ed, 'typing');
    ed.onChange(ed.value);
  });
  toggle.addEventListener('click', () => _setTagEditorSourceMode(ed, !ed.isSource));
}
