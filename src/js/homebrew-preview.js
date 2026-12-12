// =============================================================================
// HOMEBREW PREVIEW — the entry being written, shown the way the app will show it
// =============================================================================
'use strict';

// The right-hand column of the New Homebrew panel. It redraws a beat after each
// edit from `getHomebrewDraft()`, using the same builders the sheet does:
// feature cards for a class, subclass, species, feat or background, the spell
// card for a spell, a small details card for an item.
//
// Try it runs the real effects walk (`collectTagEffects()`) against a sample
// character (every score 10, the level on the slider) whose picks live only
// here, so clicking a choice in the preview changes nothing on any sheet.
// Under it, the problems list names every broken tag, unfilled field and link
// to something missing; clicking one jumps to its chip in the form.

const HB_PREVIEW_DELAY_MS = 150; // after the last edit
const HB_PREVIEW_SAMPLE_SCORE = 10;
const HB_PREVIEW_FLASH_MS = 1200; // how long a jumped-to chip is highlighted
const HB_PREVIEW_TRY_KINDS = ['class', 'subclass', 'species', 'feat', 'background'];
const HB_PREVIEW_SCOPE = 'preview'; // card-key scope, so folds and picks never touch the sheet's

const hbPreviewEl = document.getElementById('homebrew-preview');
const hbPreviewContentEl = document.getElementById('homebrew-preview-content');
const hbPreviewTryEl = document.getElementById('homebrew-preview-try');
const hbPreviewProblemsEl = document.getElementById('homebrew-preview-problems');
const hbPreviewLevelEl = document.getElementById('homebrew-preview-level');
const hbPreviewLevelInput = document.getElementById('homebrew-preview-level-input');

// The sample character: its level, and the picks made in the preview.
let hbPreviewLevel = 1;
let hbPreviewChoices = {};
let hbPreviewTimer = null;
let hbPreviewReport = null; // the last walk, which the choice buttons read

// ─── WHEN TO DRAW ───

// Queues a redraw a beat after the last edit.
function scheduleHomebrewPreview() {
  clearTimeout(hbPreviewTimer);
  hbPreviewTimer = setTimeout(renderHomebrewPreview, HB_PREVIEW_DELAY_MS);
}

// A fresh sample character for a newly opened entry: no picks, and a class
// shown at level 20 so every feature is reachable; back to the Form view.
function resetHomebrewPreview() {
  clearTimeout(hbPreviewTimer);
  hbPreviewChoices = {};
  hbPreviewReport = null;
  hbPreviewLevel = 20;
  hbPreviewContentEl.textContent = '';
  _setHomebrewPreviewView('form');
}

// Redraws the preview from the form as it stands.
function renderHomebrewPreview() {
  clearTimeout(hbPreviewTimer);
  const draft = getHomebrewDraft();
  if (!draft) return;
  const scroller = hbPreviewEl.querySelector('.hb-preview-scroll');
  const top = scroller.scrollTop;

  const model = _getHomebrewPreviewModel(draft);
  hbPreviewReport = collectTagEffects(model.sources, hbPreviewChoices);
  _renderHomebrewPreviewLevel(model.hasLevels);

  hbPreviewContentEl.textContent = '';
  hbPreviewContentEl.appendChild(model.build());
  _renderHomebrewPreviewTry(draft, model);
  _renderHomebrewPreviewProblems(draft);
  scroller.scrollTop = top;
}

function _renderHomebrewPreviewLevel(hasLevels) {
  hbPreviewLevelEl.classList.toggle('hidden', !hasLevels);
  hbPreviewLevelInput.value = hbPreviewLevel;
  document.getElementById('homebrew-preview-level-text').textContent = `Level ${hbPreviewLevel}`;
}

// ─── WHAT EACH KIND LOOKS LIKE ───

// { sources, hasLevels, build() } for a draft: the walk sources for Try it, and
// a builder for the preview's content.
function _getHomebrewPreviewModel({ kind, entry }) {
  const name = entry.name || `Unnamed ${getHomebrewKindLabel(kind).toLowerCase()}`;
  switch (kind) {
    case 'class':
    case 'subclass':
      return _getPartsPreviewModel(entry, name, entry.features ?? [], kind);
    case 'species':
      return _getPartsPreviewModel(entry, name, entry.traits ?? [], kind);
    case 'feat':
      return _getFeatPreviewModel(entry, name);
    case 'background': {
      const row = _getPreviewRow({ id: 'background', name, description: entry.description ?? '' }, true);
      return {
        sources: [_getPreviewSource(row)],
        hasLevels: false,
        build: () => _buildPreviewCards(name, [], '', [row], false),
      };
    }
    case 'spell':
      return { sources: [], hasLevels: false, build: () => _buildSpellPreview(entry, name) };
    default:
      return { sources: [], hasLevels: false, build: () => _buildItemPreview(entry, name) };
  }
}

// A class, subclass or species: its facts, its description, then a card per
// feature or trait, those above the slider's level locked.
function _getPartsPreviewModel(entry, name, parts, kind) {
  const rows = parts
    .map((p, i) => ({ ...p, order: i }))
    .sort((a, b) => (a.level ?? 1) - (b.level ?? 1) || a.order - b.order)
    .map(p =>
      _getPreviewRow(
        {
          ...p,
          name: String(p.name ?? '').trim() || 'Unnamed',
          className: kind === 'species' ? '' : kind === 'subclass' ? entry.className : name,
          subclassName: kind === 'subclass' ? name : undefined,
        },
        (p.level ?? 1) <= hbPreviewLevel,
      ),
    );
  const hasLevels = kind !== 'species' || parts.some(p => (p.level ?? 1) > 1);
  return {
    sources: rows.filter(r => r.owned).map(_getPreviewSource),
    hasLevels,
    build: () => _buildPreviewCards(name, _getPreviewFacts(entry, kind), entry.description, rows, hasLevels),
  };
}

function _getFeatPreviewModel(entry, name) {
  const feat = {
    id: 'preview',
    name,
    category: entry.category ?? 'general',
    prerequisite: entry.prerequisite ?? '',
    description: normalizeDescription(entry.description),
    abilityIncrease: null,
  };
  const row = { ...buildFeatRow(feat, 'feat', ''), owned: true };
  return {
    sources: [_getPreviewSource(row)],
    hasLevels: false,
    build: () => _buildPreviewCards(name, _getPreviewFacts(entry, 'feat'), '', [row], false),
  };
}

// A feature-card row for the preview.
function _getPreviewRow(part, isOwned) {
  return { unlocks: [], options: [], level: 1, ...part, description: String(part.description ?? ''), owned: isOwned };
}

// A walk source for a card, keyed exactly as the card is, so its pickers find their state.
function _getPreviewSource(row) {
  return { cardKey: getFeatureCardKey(row, HB_PREVIEW_SCOPE), label: row.name, description: row.description };
}

// The one-line facts under the name: "d10 hit die · Saves: Strength, Constitution".
function _getPreviewFacts(entry, kind) {
  const abilityNames = ids => (ids ?? []).map(id => ABILITIES.find(a => a.id === id)?.label ?? id).join(', ');
  const casting = { full: 'Full caster', half: 'Half caster', pact: 'Pact Magic', third: 'Third caster' }[
    entry.spellcasting
  ];
  switch (kind) {
    case 'class':
      return [
        entry.hitDie ? `${entry.hitDie} hit die` : '',
        entry.savingThrows?.length ? `Saves: ${abilityNames(entry.savingThrows)}` : '',
        casting,
      ].filter(Boolean);
    case 'subclass':
      return [entry.className ? `${entry.className} subclass` : 'Subclass', casting].filter(Boolean);
    case 'species':
      return [
        entry.creatureType,
        entry.size,
        entry.speed !== '' && entry.speed != null ? `${entry.speed} ft.` : '',
      ].filter(Boolean);
    case 'feat': {
      const inc = entry.abilityIncrease;
      return [
        `${getFeatCategoryLabel(entry.category)} feat`,
        entry.repeatable ? 'Repeatable' : '',
        inc
          ? `+1 ${inc.abilities.length ? abilityNames(inc.abilities).replace(/, ([^,]*)$/, ' or $1') : 'to any score'} (max ${inc.max})`
          : '',
      ].filter(Boolean);
    }
    default:
      return [];
  }
}

// The name, its facts, a description, then the cards.
function _buildPreviewCards(name, facts, description, rows, hasBadges) {
  const box = document.createDocumentFragment();
  box.appendChild(_buildPreviewHeading(name, facts));
  if (String(description ?? '').trim()) {
    const desc = document.createElement('div');
    desc.className = 'hb-preview-desc feature-desc';
    renderMarkdownInto(desc, description);
    box.appendChild(desc);
  }
  const list = document.createElement('div');
  list.className = 'feature-list hb-preview-cards';
  const preview = { getChoice: key => hbPreviewReport?.choices[key] ?? null };
  rows.forEach(row => list.appendChild(buildFeatureCard(row, { badge: hasBadges, scope: HB_PREVIEW_SCOPE, preview })));
  if (rows.length) box.appendChild(list);
  return box;
}

function _buildPreviewHeading(name, facts) {
  const head = document.createElement('div');
  head.className = 'hb-preview-name-row';
  const title = document.createElement('h3');
  title.className = 'hb-preview-name';
  title.textContent = name;
  head.appendChild(title);
  if (facts.length) {
    const line = document.createElement('div');
    line.className = 'hb-preview-facts';
    line.textContent = facts.join(' · ');
    head.appendChild(line);
  }
  return head;
}

function _buildSpellPreview(entry, name) {
  const box = document.createDocumentFragment();
  box.appendChild(buildSpellCard({ ...entry, name, level: entry.level ?? 0, classes: entry.classes ?? [] }));
  if (entry.classes?.length) {
    const lists = document.createElement('div');
    lists.className = 'hb-preview-facts';
    lists.textContent = `On the ${entry.classes.join(', ')} spell list${entry.classes.length > 1 ? 's' : ''}`;
    box.appendChild(lists);
  }
  return box;
}

// A small details card: name in its rarity's colour (a token, so a theme change
// needs no redraw), what it weighs and costs, its shape, and its text.
function _buildItemPreview(entry, name) {
  const card = document.createElement('div');
  card.className = 'hb-preview-item';
  const facts = [
    RARITY_META[entry.rarity]?.label,
    isStackable(entry)
      ? `${formatWeight(getItemUnitWeight(entry))} lb each`
      : `${getShapeWeight(entry.shape ?? [[1]])} lb`,
    hasCost(entry.cost) ? formatCost(entry.cost) : '',
    entry.damage ? `${entry.damage}${entry.damageType ? ' ' + entry.damageType : ''}` : '',
    entry.mastery ? `Mastery: ${entry.mastery}` : '',
    entry.attunement ? 'Requires attunement' : '',
    entry.container ? `Holds ${entry.containerCols}×${entry.containerRows}` : '',
  ].filter(Boolean);
  const head = _buildPreviewHeading(name, facts);
  head.querySelector('.hb-preview-name').style.color = `var(--rarity-${entry.rarity ?? 'common'})`;
  card.appendChild(head);

  if (!isStackable(entry)) {
    const shape = document.createElement('div');
    shape.className = 'shape-preview hb-preview-shape';
    renderShapePreview(shape, entry.shape ?? [[1]]);
    card.appendChild(shape);
  }
  if (String(entry.description ?? '').trim()) {
    const desc = document.createElement('div');
    desc.className = 'hb-preview-desc feature-desc';
    renderMarkdownInto(desc, entry.description);
    card.appendChild(desc);
  }
  if (entry.tags?.length) {
    const tags = document.createElement('div');
    tags.className = 'hb-preview-facts';
    tags.textContent = entry.tags.join(', ');
    card.appendChild(tags);
  }
  return card;
}

// ─── TRY IT ───

// What the tags do to the sample character, line by line.
function _renderHomebrewPreviewTry(draft, model) {
  const box = hbPreviewTryEl;
  box.textContent = '';
  const isShown = HB_PREVIEW_TRY_KINDS.includes(draft.kind);
  box.classList.toggle('hidden', !isShown);
  if (!isShown) return;

  const head = document.createElement('div');
  head.className = 'hb-preview-section-head';
  const title = document.createElement('span');
  title.className = 'hb-preview-section-title';
  title.textContent = 'Try it';
  const who = document.createElement('span');
  who.className = 'hb-preview-section-note';
  who.textContent = model.hasLevels
    ? `Level ${hbPreviewLevel}, every score ${HB_PREVIEW_SAMPLE_SCORE}`
    : `Every score ${HB_PREVIEW_SAMPLE_SCORE}`;
  head.append(title, who);
  if (Object.keys(hbPreviewChoices).length) {
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn-sm hb-preview-reset';
    reset.textContent = 'Clear picks';
    reset.addEventListener('click', () => {
      hbPreviewChoices = {};
      renderHomebrewPreview();
    });
    head.appendChild(reset);
  }
  box.appendChild(head);

  const lines = _getHomebrewPreviewTryLines(draft, hbPreviewReport);
  const list = document.createElement('ul');
  list.className = 'hb-preview-try-list';
  if (!lines.length) lines.push({ text: 'Nothing yet. Tags you add show what they do here.', isQuiet: true });
  lines.forEach(({ text, isQuiet }) => {
    const li = document.createElement('li');
    li.textContent = text;
    if (isQuiet) li.className = 'quiet';
    list.appendChild(li);
  });
  box.appendChild(list);
}

// [{ text, isQuiet? }]: each stat's before and after, then proficiencies,
// grants, and how many choices are still to make.
function _getHomebrewPreviewTryLines(draft, report) {
  const lines = [];
  const stats = new Map();
  report.effects
    .filter(e => e.kind === 'stat')
    .forEach(e => {
      if (!stats.has(e.stat)) stats.set(e.stat, []);
      stats.get(e.stat).push(e);
    });
  TAG_STAT_TARGETS.forEach(target => {
    const effects = stats.get(target.id);
    if (!effects) return;
    const base = _getHomebrewPreviewStatBase(target.id, draft);
    const isAbility = ABILITIES.some(a => a.id === target.id);
    const { total } = applyStatEffects(base, effects, isAbility ? { min: 0, max: ABILITY_SCORE_MAX } : { min: 0 });
    lines.push({
      text:
        target.id === 'hp-max'
          ? `${target.label} ${total - base >= 0 ? '+' : '−'}${Math.abs(total - base)}`
          : `${target.label} ${base} → ${total}`,
    });
  });

  report.effects
    .filter(e => e.kind === 'prof')
    .forEach(e => {
      lines.push({
        text: `${e.level === PROF_EXPERTISE ? 'Expertise' : 'Proficiency'} in ${getRefDisplayName(e.refKind, e.id)}`,
      });
    });
  report.effects
    .filter(e => e.kind === 'grant')
    .forEach(e => {
      const what = REF_KIND_SINGULAR[e.refKind]?.toLowerCase() ?? e.refKind;
      const count = e.refKind === 'item' && e.count > 1 ? `${e.count} × ` : '';
      lines.push({ text: `Gains ${count}${getRefDisplayName(e.refKind, e.id)} (${what})` });
    });

  const pending = Object.values(report.choices).filter(c => c.status !== 'made').length;
  if (pending) lines.push({ text: `${pending} choice${pending === 1 ? '' : 's'} still to make`, isQuiet: true });
  return lines;
}

// Where a stat starts on the sample character.
function _getHomebrewPreviewStatBase(statId, draft) {
  if (ABILITIES.some(a => a.id === statId)) return HB_PREVIEW_SAMPLE_SCORE;
  switch (statId) {
    case 'ac':
      return 10;
    case 'speed':
      return draft.kind === 'species' && draft.entry.speed !== '' ? Number(draft.entry.speed) || 0 : 30;
    case 'passive-perception':
      return 10;
    default:
      return 0;
  }
}

// A choice clicked in the preview: picks change here only.
function _onHomebrewPreviewChoiceClick(e) {
  const btn = e.target.closest('.tag-choice-option');
  const picker = btn?.closest('.tag-choice-picker');
  if (!picker || btn.disabled) return;
  const key = picker.dataset.choiceKey;
  const choice = hbPreviewReport?.choices[key];
  if (!choice) return;
  const next = getNextTagChoicePicks(choice, hbPreviewChoices[key]?.picks, Number(btn.dataset.index));
  if (!next) return;
  // An option leaving the set takes its nested picks with it.
  next.undone.forEach(j =>
    Object.keys(hbPreviewChoices)
      .filter(k => isEffectKeyUnder(k, `${key}.${j}`))
      .forEach(k => delete hbPreviewChoices[k]),
  );
  if (next.picks.length) hbPreviewChoices[key] = { picks: next.picks, fp: choice.fp };
  else delete hbPreviewChoices[key];
  renderHomebrewPreview();
}

// ─── PROBLEMS ───

// Every tag field of the draft: [{ label, text, fieldKey, partId }].
function _getHomebrewTagFields(draft) {
  const fields = [
    { label: 'Description', text: draft.values.description ?? '', fieldKey: 'description', partId: null },
  ];
  const word = draft.kind === 'species' ? 'Trait' : 'Feature';
  [...(draft.values.features ?? []), ...(draft.values.traits ?? [])].forEach(part => {
    const name = String(part.name ?? '').trim();
    fields.push({
      label: name ? `${word} “${name}”` : `Unnamed ${word.toLowerCase()}`,
      text: part.description ?? '',
      fieldKey: null,
      partId: part.id,
    });
  });
  return fields;
}

// [{ where, message, fieldKey, partId, ordinal }]: broken tags, unfilled or
// mistyped fields, and links to things that don't exist or aren't enabled.
// `ordinal` counts the chips before it, which is how the jump finds it.
function _getHomebrewTagProblems(draft) {
  const problems = [];
  _getHomebrewTagFields(draft).forEach(field => {
    let ordinal = -1;
    getParsedTagDoc(field.text).children.forEach(node => {
      if (node.type === 'text') return;
      ordinal++;
      const add = message =>
        problems.push({ where: field.label, message, fieldKey: field.fieldKey, partId: field.partId, ordinal });
      if (node.type === 'invalid') {
        add(`A broken tag: ${node.error}`);
        return;
      }
      if (node.type === 'tag') getTagProblems(node).forEach(p => add(p.message));
      getTagTreeNodes({ children: [node] }).forEach(({ node: n }) => {
        if (n.type === 'ref' && !resolveRef(n.kind, n.id)) {
          add(
            `Links to a ${(REF_KIND_SINGULAR[n.kind] ?? n.kind).toLowerCase()} that doesn't exist or isn't enabled (“${n.id}”)`,
          );
        }
      });
    });
  });
  return problems;
}

function _renderHomebrewPreviewProblems(draft) {
  const box = hbPreviewProblemsEl;
  box.textContent = '';
  const problems = _getHomebrewTagProblems(draft);
  box.classList.toggle('hidden', !problems.length);
  if (!problems.length) return;

  const head = document.createElement('div');
  head.className = 'hb-preview-section-head';
  const title = document.createElement('span');
  title.className = 'hb-preview-section-title';
  title.textContent = `Problems (${problems.length})`;
  head.appendChild(title);
  box.appendChild(head);

  problems.forEach(problem => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hb-preview-problem';
    btn.title = 'Show it in the form';
    const where = document.createElement('span');
    where.className = 'hb-preview-problem-where';
    where.textContent = problem.where;
    btn.append(where, document.createTextNode(problem.message));
    btn.addEventListener('click', () => _jumpToHomebrewProblem(problem));
    box.appendChild(btn);
  });
}

// Scrolls the form to the problem's chip, flashes it, and focuses its first
// unfilled field (or its first field, when none is unfilled).
function _jumpToHomebrewProblem(problem) {
  _setHomebrewPreviewView('form');
  const editor = getHomebrewTagEditorEl(problem.fieldKey, problem.partId);
  if (!editor) return;
  const chip = editor.querySelectorAll('.te-surface > .te-top')[problem.ordinal];
  const target = chip ?? editor;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.classList.add('te-flash');
  setTimeout(() => target.classList.remove('te-flash'), HB_PREVIEW_FLASH_MS);
  const missing = chip?.querySelector('.te-missing');
  const control = missing?.matches('input, select') ? missing : missing?.querySelector('[data-focus-key]');
  if (control) control.focus({ preventScroll: true });
  else if (!chip || !focusEditorChipControl(chip, '')) editor.querySelector('.te-surface')?.focus();
}

// ─── THE NARROW VIEW ───

// Under the two-column width, one of the form or the preview shows at a time.
function _setHomebrewPreviewView(view) {
  document.getElementById('homebrew-edit-body').classList.toggle('show-preview', view === 'preview');
  document.querySelectorAll('#homebrew-view-toggle .hb-view-btn').forEach(btn => {
    const isActive = btn.dataset.hbView === view;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', String(isActive));
  });
  if (view === 'preview') renderHomebrewPreview();
}

// ─── WIRING ───

hbPreviewContentEl.addEventListener('click', _onHomebrewPreviewChoiceClick);
hbPreviewLevelInput.addEventListener('input', () => {
  hbPreviewLevel = parseInt(hbPreviewLevelInput.value, 10) || 1;
  renderHomebrewPreview();
});
document.getElementById('homebrew-view-toggle').addEventListener('click', e => {
  const btn = e.target.closest('.hb-view-btn');
  if (btn) _setHomebrewPreviewView(btn.dataset.hbView);
});
