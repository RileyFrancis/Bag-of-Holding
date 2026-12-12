// =============================================================================
// TAG MENU — the `/` and `@` typeahead the tag editor inserts tags and refs from
// =============================================================================
'use strict';

// One shared popup for every tag editor. It lists tags (`/`) and things to link
// (`@`) that fit where they are going, filtered as the query changes: prefix
// matches first, then word starts, then substrings (tags.js ranks them). Two
// ways to drive it:
//   prose  the editor owns the query (the text typed after the trigger) and
//          forwards ↑ ↓ Enter Tab to `handleTagMenuKey()`;
//   slot   a field inside a chip has no text of its own, so the menu shows its
//          own search box and handles its keys itself.
// Escape closes it (registerEscapeLayer) and leaves any typed text as prose.

const TAG_MENU_REFS_PER_GROUP = 5;
const TAG_MENU_GAP = 4; // px between the anchor and the menu
const TAG_MENU_MAX_HEIGHT = 300; // px, matches tag-editor.css

const tagMenuEl = document.createElement('div');
tagMenuEl.className = 'tag-menu hidden';
tagMenuEl.setAttribute('role', 'listbox');
const tagMenuSearchEl = document.createElement('input');
tagMenuSearchEl.type = 'text';
tagMenuSearchEl.className = 'tag-menu-search';
tagMenuSearchEl.placeholder = 'Search, or / for tags, @ for links';
tagMenuSearchEl.setAttribute('aria-label', 'Search tags and links');
const tagMenuListEl = document.createElement('div');
tagMenuListEl.className = 'tag-menu-list';
tagMenuEl.append(tagMenuSearchEl, tagMenuListEl);
document.body.appendChild(tagMenuEl);

// The open menu: { mode, accepts: { tagType, refKinds }, onPick, onClose, items, active }.
// `tagType` is a field type (null in prose accepts every tag; false accepts none).
let tagMenu = null;

// ─── OPENING AND CLOSING ───

// Opens the menu under `anchorRect`. `mode` is 'prose' or 'slot'; `query` the
// text so far ('/' or '@' leads it in prose). `onPick(node)` gets a fresh tag
// node or a ref node. `onClose(wasPicked)` runs whenever it closes.
function openTagMenu({ mode, anchorRect, query = '', accepts, onPick, onClose = () => {} }) {
  if (tagMenu) closeTagMenu();
  tagMenu = { mode, accepts, onPick, onClose, items: [], active: 0 };
  tagMenuEl.classList.remove('hidden');
  tagMenuEl.classList.toggle('slot', mode === 'slot');
  tagMenuSearchEl.classList.toggle('hidden', mode !== 'slot');
  tagMenuSearchEl.value = mode === 'slot' ? query : '';
  setTagMenuQuery(query);
  _positionTagMenu(anchorRect);
  if (mode === 'slot') tagMenuSearchEl.focus();
}

// Closes the menu, if open. `wasPicked` tells its owner whether something went in.
function closeTagMenu(wasPicked = false) {
  if (!tagMenu) return;
  const { onClose } = tagMenu;
  tagMenu = null;
  tagMenuEl.classList.add('hidden');
  tagMenuListEl.textContent = '';
  onClose(wasPicked);
}

// Whether the menu is showing.
function isTagMenuOpen() {
  return !!tagMenu;
}

// Re-filters the list for a new query; in prose the editor calls this as you type.
// Returns how many entries match, so the editor can give up on a dead query.
function setTagMenuQuery(query) {
  if (!tagMenu) return 0;
  tagMenu.items = _getTagMenuItems(query, tagMenu.accepts);
  tagMenu.active = 0;
  _renderTagMenuList(query);
  return tagMenu.items.length;
}

function _positionTagMenu(anchorRect) {
  const width = tagMenuEl.offsetWidth;
  const height = Math.min(TAG_MENU_MAX_HEIGHT, tagMenuEl.scrollHeight);
  const below = window.innerHeight - anchorRect.bottom;
  // Flips above the caret when there is not room for it below.
  const top =
    below < height + TAG_MENU_GAP && anchorRect.top > below
      ? anchorRect.top - height - TAG_MENU_GAP
      : anchorRect.bottom + TAG_MENU_GAP;
  const left = Math.max(TAG_MENU_GAP, Math.min(anchorRect.left, window.innerWidth - width - TAG_MENU_GAP));
  tagMenuEl.style.top = `${Math.max(TAG_MENU_GAP, top)}px`;
  tagMenuEl.style.left = `${left}px`;
}

// ─── WHAT IT LISTS ───

// Entries for a query: [{ isTag, name?, kind?, id?, label, detail, isHomebrew,
// matchIndex, matchLength, group? }]. A leading '/' narrows to tags, '@' to refs.
function _getTagMenuItems(rawQuery, accepts) {
  let query = String(rawQuery ?? '');
  let wantsTags = accepts.tagType !== false;
  let wantsRefs = accepts.refKinds.length > 0;
  if (query.startsWith('/')) {
    wantsRefs = false;
    query = query.slice(1);
  } else if (query.startsWith('@')) {
    wantsTags = false;
    query = query.slice(1);
  }
  const q = query.trim().toLowerCase();

  const items = [];
  if (wantsTags) {
    searchTags(q, accepts.tagType).forEach(t =>
      items.push({
        isTag: true,
        name: t.name,
        label: t.label,
        detail: t.description,
        matchIndex: t.matchIndex,
        matchLength: q.length,
        group: 'Tags',
      }),
    );
  }
  if (wantsRefs) {
    searchRefs(query, { kinds: accepts.refKinds, perGroup: TAG_MENU_REFS_PER_GROUP }).forEach(group => {
      // "spell:mend" narrows the kind; the highlight is for the part after the colon.
      const shown = query.includes(':') ? query.slice(query.indexOf(':') + 1).trim() : q;
      group.entries.forEach(e =>
        items.push({
          isTag: false,
          kind: e.kind,
          id: e.id,
          label: e.name,
          detail: e.detail ?? '',
          isHomebrew: !!e.isHomebrew,
          matchIndex: e.matchIndex,
          matchLength: shown.length,
          group: group.label,
        }),
      );
    });
  }
  return items;
}

function _renderTagMenuList(query) {
  tagMenuListEl.textContent = '';
  if (!tagMenu.items.length) {
    const empty = document.createElement('div');
    empty.className = 'tag-menu-empty';
    empty.textContent = String(query ?? '').replace(/^[/@]/, '') ? 'Nothing matches' : 'Nothing fits here';
    tagMenuListEl.appendChild(empty);
    return;
  }
  let lastGroup = null;
  tagMenu.items.forEach((item, i) => {
    if (item.group !== lastGroup) {
      lastGroup = item.group;
      const head = document.createElement('div');
      head.className = 'tag-menu-group';
      head.textContent = item.group;
      tagMenuListEl.appendChild(head);
    }
    tagMenuListEl.appendChild(_buildTagMenuRow(item, i));
  });
}

function _buildTagMenuRow(item, i) {
  const row = document.createElement('div');
  row.className = 'tag-menu-row' + (i === tagMenu.active ? ' active' : '');
  row.dataset.index = i;
  row.setAttribute('role', 'option');

  const name = document.createElement('span');
  name.className = 'tag-menu-name';
  const label = item.isTag ? `/${item.name}` : item.label;
  // The tag's name is matched after its '/', so the highlight shifts one along.
  const at = item.matchIndex >= 0 ? item.matchIndex + (item.isTag ? 1 : 0) : -1;
  if (at >= 0 && item.matchLength) {
    const mark = document.createElement('mark');
    mark.textContent = label.slice(at, at + item.matchLength);
    name.append(label.slice(0, at), mark, label.slice(at + item.matchLength));
  } else {
    name.textContent = label;
  }
  row.appendChild(name);

  if (item.isHomebrew) {
    const badge = document.createElement('span');
    badge.className = 'tag-menu-badge';
    badge.textContent = 'HB';
    row.appendChild(badge);
  }
  if (item.detail) {
    const detail = document.createElement('span');
    detail.className = 'tag-menu-detail';
    detail.textContent = item.detail;
    row.appendChild(detail);
  }
  return row;
}

function _setTagMenuActive(i) {
  if (!tagMenu?.items.length) return;
  tagMenu.active = (i + tagMenu.items.length) % tagMenu.items.length;
  tagMenuListEl.querySelectorAll('.tag-menu-row').forEach(row => {
    const isActive = Number(row.dataset.index) === tagMenu.active;
    row.classList.toggle('active', isActive);
    if (isActive) row.scrollIntoView({ block: 'nearest' });
  });
}

// ─── PICKING ───

// A fresh node for a menu entry: a tag with its defaults filled in, or a ref.
function _createNodeForTagMenuItem(item) {
  return item.isTag ? createDefaultTagNode(item.name) : { type: 'ref', kind: item.kind, id: item.id };
}

function _pickTagMenuItem(i) {
  const item = tagMenu?.items[i];
  if (!item) return;
  const { onPick } = tagMenu;
  const node = _createNodeForTagMenuItem(item);
  closeTagMenu(true);
  onPick(node);
}

// A key pressed while the menu is open in prose. Returns whether the menu used it.
function handleTagMenuKey(e) {
  if (!tagMenu) return false;
  switch (e.key) {
    case 'ArrowDown':
      _setTagMenuActive(tagMenu.active + 1);
      return true;
    case 'ArrowUp':
      _setTagMenuActive(tagMenu.active - 1);
      return true;
    case 'Enter':
    case 'Tab':
      if (!tagMenu.items.length) return false;
      _pickTagMenuItem(tagMenu.active);
      return true;
    default:
      return false;
  }
}

// A new tag of `name` with sensible defaults, so it does something as soon as
// it lands; refs and the stat it changes are left for the author to fill.
function createDefaultTagNode(name) {
  const number = value => ({ type: 'number', value });
  const word = value => ({ type: 'word', value });
  const defaults = {
    choice: { count: number(1), options: { type: 'list', items: [] } },
    stat: { op: word('add'), value: number(1) },
    grant: {},
    prof: { level: word('proficient') },
  };
  return { type: 'tag', name, fields: { ...(defaults[name] ?? {}) } };
}

// ─── WIRING ───

tagMenuSearchEl.addEventListener('input', () => setTagMenuQuery(tagMenuSearchEl.value));
tagMenuSearchEl.addEventListener('keydown', e => {
  if (e.key === 'Tab' && !tagMenu?.items.length) {
    closeTagMenu();
    return;
  }
  if (handleTagMenuKey(e)) e.preventDefault();
});
// mousedown, not click: the editor's caret must not move before the pick lands.
tagMenuEl.addEventListener('mousedown', e => {
  if (e.target === tagMenuSearchEl) return;
  e.preventDefault();
  const row = e.target.closest('.tag-menu-row');
  if (row) _pickTagMenuItem(Number(row.dataset.index));
});
tagMenuListEl.addEventListener('mousemove', e => {
  const row = e.target.closest('.tag-menu-row');
  if (row && Number(row.dataset.index) !== tagMenu?.active) _setTagMenuActive(Number(row.dataset.index));
});
// A press anywhere else closes it; capture, so a handler that stops it can't keep it open.
document.addEventListener(
  'pointerdown',
  e => {
    if (tagMenu && !tagMenuEl.contains(e.target)) closeTagMenu();
  },
  { capture: true },
);

registerEscapeLayer(ESCAPE_TIER.POPUP, isTagMenuOpen, () => closeTagMenu());
