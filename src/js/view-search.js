// =============================================================================
// VIEW-SEARCH — The search button in the top left of the inventory and spell
// sheet: its bar slides out to the right, and whatever doesn't match is greyed
// =============================================================================
'use strict';

const viewSearchDockEl = document.getElementById('view-search-dock');
const viewSearchBtn = document.getElementById('view-search-btn');
const viewSearchTrayEl = document.getElementById('view-search-tray');
const viewSearchInputEl = document.getElementById('view-search-input');

// The lists whose children are greyed. Each redraw replaces their children,
// which the observer below answers by greying the new ones.
const VIEW_SEARCH_ITEM_LIST_IDS = ['inventory-grid', 'inventory-list', 'stash-list'];
const VIEW_SEARCH_SPELL_LIST_IDS = ['spell-list'];

// Session-only, like Browse's own search box. Kept while the bar is folded, so
// you can act on what it found; Escape clears it.
let viewSearchTerms = [];

// ─── MATCHING ────────────────────────────────────────────────────────────────
function _getSearchTerms(text) {
  return text.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

// Every term must appear somewhere in the haystack.
function _doesTextMatchTerms(haystack, terms) {
  const text = haystack.toLowerCase();
  return terms.every(term => text.includes(term));
}

function _getItemSearchText(instanceId) {
  const inst = state.instances[instanceId];
  const template = inst && state.db[inst.templateId];
  if (!template) return '';
  return [template.name, template.rarity, ...(template.tags ?? [])].join(' ');
}

function _getSpellSearchText(spell) {
  return spell ? [spell.name, spell.school].join(' ') : '';
}

// Whether the search is narrowing anything right now.
function isViewSearchActive() {
  return viewSearchTerms.length > 0;
}

// ─── GREYING ─────────────────────────────────────────────────────────────────
// Re-greys every searchable element in the inventory and spell lists.
function applyViewSearch() {
  const terms = viewSearchTerms;
  viewSearchDockEl.classList.toggle('filtering', terms.length > 0);

  VIEW_SEARCH_ITEM_LIST_IDS.forEach(id => {
    document
      .getElementById(id)
      ?.querySelectorAll(':scope > [data-instance-id]')
      .forEach(el => {
        const isMiss = terms.length > 0 && !_doesTextMatchTerms(_getItemSearchText(el.dataset.instanceId), terms);
        el.classList.toggle('search-miss', isMiss);
      });
  });

  // Built only when needed: most redraws happen with no search on.
  const spellById = terms.length ? new Map(getAllSpells().map(s => [s.id, s])) : null;
  VIEW_SEARCH_SPELL_LIST_IDS.forEach(id => {
    document
      .getElementById(id)
      ?.querySelectorAll(':scope > [data-spell-id]')
      .forEach(el => {
        const isMiss =
          !!spellById && !_doesTextMatchTerms(_getSpellSearchText(spellById.get(el.dataset.spellId)), terms);
        el.classList.toggle('search-miss', isMiss);
      });
  });
}

// ─── THE BAR ─────────────────────────────────────────────────────────────────
function isViewSearchOpen() {
  return viewSearchDockEl.classList.contains('open');
}

function _setViewSearchOpen(isOpen) {
  viewSearchDockEl.classList.toggle('open', isOpen);
  viewSearchTrayEl.setAttribute('aria-hidden', String(!isOpen));
  viewSearchBtn.setAttribute('aria-expanded', String(isOpen));
  // Out of the tab order while folded, so Tab never lands in a hidden box.
  viewSearchInputEl.tabIndex = isOpen ? 0 : -1;
  if (isOpen) {
    viewSearchInputEl.focus();
    viewSearchInputEl.select();
  } else if (viewSearchTrayEl.contains(document.activeElement)) {
    viewSearchInputEl.blur();
  }
}

// Folds the bar away, keeping whatever it is searching for.
function closeViewSearch() {
  _setViewSearchOpen(false);
}

function _clearAndCloseViewSearch() {
  viewSearchInputEl.value = '';
  viewSearchTerms = [];
  applyViewSearch();
  closeViewSearch();
}

viewSearchBtn.addEventListener('click', () => _setViewSearchOpen(!isViewSearchOpen()));

viewSearchInputEl.addEventListener('input', () => {
  viewSearchTerms = _getSearchTerms(viewSearchInputEl.value);
  applyViewSearch();
});

// A click anywhere else folds the bar away.
document.addEventListener('pointerdown', e => {
  if (isViewSearchOpen() && !viewSearchDockEl.contains(e.target)) closeViewSearch();
});
registerEscapeLayer(ESCAPE_TIER.TRAY, isViewSearchOpen, _clearAndCloseViewSearch);

// Childlist only: the greying's own class changes never fire it. New elements
// start ungreyed, so with no search on there is nothing to do.
const viewSearchObserver = new MutationObserver(() => {
  if (isViewSearchActive()) applyViewSearch();
});
[...VIEW_SEARCH_ITEM_LIST_IDS, ...VIEW_SEARCH_SPELL_LIST_IDS].forEach(id => {
  const el = document.getElementById(id);
  if (el) viewSearchObserver.observe(el, { childList: true });
});
