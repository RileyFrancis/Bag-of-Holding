// =============================================================================
// EFFECTS — what homebrew tags do to a character, worked out from what it owns
// =============================================================================
'use strict';

// Every owned source (species traits, class features at level, feats, a homebrew
// background) is parsed for tags, each `/choice` is resolved against the saved
// picks, and the result is a flat list of effects:
//   { key, label, kind: 'stat', stat, op, value, max? }
//   { key, label, kind: 'prof', refKind, id, level }     level 1 proficient, 2 expertise
//   { key, label, kind: 'grant', refKind, id, prepared?, uses?, count? }
// Effects are derived at render time and NEVER written into the save, so losing
// a level, changing a pick or disabling homebrew undoes itself. Items are the
// one exception: the inventory is real state, so an item grant drops into the
// stash once and `character.grantLedger[key]` records it was given.
//
// Keys. A tag's key is its card key plus its child index in the description
// (`class:hb_x:0`); option j of a choice adds `.j` (`class:hb_x:0.2`). A choice
// is saved in `featureChoices` under its own key as { picks: [j…], fp }, where
// `fp` fingerprints its count and options, so editing the homebrew turns an old
// pick stale instead of silently pointing at a different option. A feat granted
// by a tag gets the card key `feat:<grant key>`, a feature `grant:<grant key>`.
// Shared with test-effects.js, which runs the pure half under Node.

const EFFECT_MAX_SOURCES = 200; // sources walked per character, granted ones included
const EFFECT_MEMO_SIZE = 4; // characters remembered (yours, plus whoever is on screen)

// Card key prefixes a granted feat or feature adds in front of its grant key.
const GRANTED_CARD_PREFIX_RE = /^(?:feat|grant):/;

// Parsed descriptions keyed by raw text; a description never changes in place.
const effectDocCache = new Map();
const effectsMemo = new Map(); // signature → report

// ─── THE PURE WALK ───

// Walks `sources` ([{ cardKey, label, description }]) against the saved picks.
// `getGrantedSource(effect, source)` returns a further source for a granted feat
// or feature, or null. Returns { effects, choices, grantedSources }, where
// `choices[key]` is { key, cardKey, count, optionCount, picks, fp, status } and
// status is 'open' | 'partial' | 'made' | 'stale'.
function collectTagEffects(sources, featureChoices, getGrantedSource = () => null) {
  const report = { effects: [], choices: {}, grantedSources: [] };
  const queue = [...sources];
  const seen = new Set();
  while (queue.length && seen.size < EFFECT_MAX_SOURCES) {
    const source = queue.shift();
    if (!source?.cardKey || seen.has(source.cardKey)) continue;
    seen.add(source.cardKey);

    const before = report.effects.length;
    getParsedTagDoc(source.description).children.forEach((node, i) => {
      if (node.type === 'tag') _collectFromTag(node, `${source.cardKey}:${i}`, source, featureChoices, report);
    });

    // A granted feat or feature is a source of its own, walked after this one.
    // `chain` is what granted it, so a feat granting itself stops at once.
    report.effects.slice(before).forEach(effect => {
      if (effect.kind !== 'grant' || (effect.refKind !== 'feat' && effect.refKind !== 'feature')) return;
      const link = `${effect.refKind}:${effect.id}`;
      if (source.chain?.includes(link)) return;
      const granted = getGrantedSource(effect, source);
      if (!granted) return;
      granted.chain = [...(source.chain ?? []), link];
      report.grantedSources.push(granted);
      queue.push(granted);
    });
  }
  return report;
}

// A description's tag tree, parsed once per distinct string. Shared with tag-choices.js.
function getParsedTagDoc(description) {
  const text = String(description ?? '');
  if (!hasTagSyntax(text)) return { type: 'doc', children: [] };
  let doc = effectDocCache.get(text);
  if (!doc) {
    doc = parseTagString(text);
    effectDocCache.set(text, doc);
  }
  return doc;
}

// One tag at `key`. A tag with any problem does nothing, so a half-built one
// can neither apply nor be picked.
function _collectFromTag(node, key, source, featureChoices, report) {
  if (getTagProblems(node).length) return;
  const f = node.fields;
  const base = { key, label: source.label, cardKey: source.cardKey };
  switch (node.name) {
    case 'stat':
      report.effects.push({
        ...base,
        kind: 'stat',
        stat: f.stat.value,
        op: f.op.value,
        value: f.value.value,
        max: f.max?.value ?? null,
      });
      return;
    case 'prof':
      report.effects.push({
        ...base,
        kind: 'prof',
        refKind: f.what.kind,
        id: f.what.id,
        level: f.level.value === 'expertise' ? PROF_EXPERTISE : PROF_PROFICIENT,
      });
      return;
    case 'grant':
      report.effects.push({
        ...base,
        kind: 'grant',
        refKind: f.what.kind,
        id: f.what.id,
        prepared: f.prepared?.value ?? null,
        uses: f.uses?.value ?? null,
        count: f.count?.value ?? 1,
      });
      return;
    case 'choice':
      _collectFromChoice(node, key, source, featureChoices, report);
  }
}

function _collectFromChoice(node, key, source, featureChoices, report) {
  const count = node.fields.count.value;
  const options = node.fields.options.items;
  const fp = getTagChoiceFingerprint(node);
  const saved = featureChoices?.[key];
  const choice = { key, cardKey: source.cardKey, count, optionCount: options.length, picks: [], fp, status: 'open' };
  report.choices[key] = choice;
  if (saved === undefined || saved === null) return;
  if (saved?.fp !== fp || !Array.isArray(saved.picks)) {
    choice.status = 'stale';
    return;
  }

  choice.picks = [...new Set(saved.picks)]
    .filter(j => Number.isInteger(j) && j >= 0 && j < options.length)
    .slice(0, count);
  choice.status =
    choice.picks.length >= Math.min(count, options.length) ? 'made' : choice.picks.length ? 'partial' : 'open';

  choice.picks.forEach(j => {
    const option = options[j];
    const optionKey = `${key}.${j}`;
    if (option.type === 'tag') {
      _collectFromTag(option, optionKey, source, featureChoices, report);
      return;
    }
    // A bare ref in a choice means "grant it", or "proficient in it" for a proficiency kind.
    const base = { key: optionKey, label: source.label, cardKey: source.cardKey };
    if (TAG_PROF_REF_KINDS.includes(option.kind)) {
      report.effects.push({ ...base, kind: 'prof', refKind: option.kind, id: option.id, level: PROF_PROFICIENT });
    } else {
      report.effects.push({
        ...base,
        kind: 'grant',
        refKind: option.kind,
        id: option.id,
        prepared: null,
        uses: null,
        count: 1,
      });
    }
  });
}

// A short hash of a choice's count and options. A pick saved under another one is stale.
function getTagChoiceFingerprint(choiceNode) {
  const text = `${choiceNode.fields.count?.value}|${serializeTagNode(choiceNode.fields.options)}`;
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

// Whether `key` is `prefix` or lies under it: an option of it, a tag nested in
// it, or a card (or that card's tags) a grant under it brought.
function isEffectKeyUnder(key, prefix) {
  let s = String(key);
  for (;;) {
    if (s === prefix || s.startsWith(prefix + '.') || s.startsWith(prefix + ':')) return true;
    const m = GRANTED_CARD_PREFIX_RE.exec(s);
    if (!m) return false;
    s = s.slice(m[0].length);
  }
}

// The stat's value after its effects: adds and subtracts first (an add with a
// `max` never takes the value past it, nor pulls it back down), then sets, which
// only ever raise ("your Strength becomes 19" does nothing at 20). Returns
// { base, total, lines }, `lines` being one "+1 Actor" per effect.
function applyStatEffects(base, effects, { min = -Infinity, max = Infinity } = {}) {
  let total = base;
  const lines = [];
  effects
    .filter(e => e.op !== 'set')
    .forEach(e => {
      const step = e.op === 'subtract' ? -e.value : e.value;
      total = step > 0 && e.max !== null ? Math.max(total, Math.min(total + step, e.max)) : total + step;
      lines.push(`${step < 0 ? '−' : '+'}${Math.abs(step)} ${e.label}${e.max !== null ? ` (max ${e.max})` : ''}`);
    });
  effects
    .filter(e => e.op === 'set')
    .forEach(e => {
      total = Math.max(total, e.value);
      lines.push(`Becomes ${e.value} · ${e.label}`);
    });
  return { base, total: Math.max(min, Math.min(max, total)), lines };
}

// ─── THE CHARACTER'S SOURCES ───

// Everything the character owns that can carry tags, as walk sources.
function _getCharacterEffectSources(character) {
  const sources = [];
  getOwnedSpeciesTraitRows(character).forEach(row =>
    sources.push({ cardKey: getFeatureCardKey(row, 'species'), label: row.name, description: row.description }),
  );
  getOwnedClassFeatureRows(character).forEach(row =>
    sources.push({
      cardKey: getFeatureCardKey(row, 'class'),
      label: `${row.name} (${row.subclassName ?? row.className} ${row.level})`,
      description: row.description,
    }),
  );
  getPickedFeatRows(character).forEach(row =>
    sources.push({ cardKey: getFeatureCardKey(row, 'feat'), label: row.name, description: row.description }),
  );
  const background = _findHomebrewBackground(character);
  if (background) {
    sources.push({
      cardKey: `background:${background.id}`,
      label: background.name,
      description: normalizeDescription(background.description),
    });
  }
  return sources;
}

// The usable homebrew background the character's free-text background names, or null.
function _findHomebrewBackground(character) {
  const key = String(character?.background ?? '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  return (
    getUsableHomebrewOfKind('background').find(
      b =>
        String(b.name ?? '')
          .trim()
          .toLowerCase() === key || b.id === key,
    ) ?? null
  );
}

// A granted feat or feature as a source carrying its card row, or null when it is gone.
function _getGrantedEffectSource(effect, parent) {
  if (effect.refKind === 'feat') {
    const feat = findFeatById(effect.id);
    if (!feat) return null;
    const row = buildFeatRow(feat, effect.key, `Granted by ${parent.label}`);
    return { cardKey: getFeatureCardKey(row, 'feat'), label: feat.name, description: row.description, row };
  }
  const feature = findFeatureById(effect.id);
  if (!feature) return null;
  const row = { ...feature, id: effect.key, owned: true, isTagGranted: true, tag: `Granted by ${parent.label}` };
  return { cardKey: getFeatureCardKey(row, 'grant'), label: feature.name, description: row.description, row };
}

// What a character's tags add up to: { effects, choices, grantedSources }.
// Memoised on everything the walk reads.
function getCharacterEffects(character) {
  if (!character) return { effects: [], choices: {}, grantedSources: [] };
  const sig = getEffectsSignature(character);
  const hit = effectsMemo.get(sig);
  if (hit) return hit;
  const report = collectTagEffects(
    _getCharacterEffectSources(character),
    character.featureChoices,
    _getGrantedEffectSource,
  );
  if (effectsMemo.size >= EFFECT_MEMO_SIZE) effectsMemo.delete(effectsMemo.keys().next().value);
  effectsMemo.set(sig, report);
  return report;
}

// What the effects depend on. Part of every sheet section signature that shows them.
function getEffectsSignature(character) {
  const c = character ?? {};
  return JSON.stringify([
    c.id,
    getClassEntries(c).map(e => [e.name, e.level, e.subclass]),
    c.level,
    c.race,
    c.background,
    c.feats ?? [],
    c.featureChoices ?? {},
    getHomebrewUsableKey(),
  ]);
}

// ─── READING THE EFFECTS ───

function _getEffectsOfKind(character, kind) {
  return getCharacterEffects(character).effects.filter(e => e.kind === kind);
}

// A stat after its effects: { base, total, lines }. `base` is the sheet's own value.
function getStatBreakdown(character, statId, base) {
  const isAbility = ABILITIES.some(a => a.id === statId);
  const effects = _getEffectsOfKind(character, 'stat').filter(e => e.stat === statId);
  return applyStatEffects(base, effects, isAbility ? { min: 0, max: ABILITY_SCORE_MAX } : { min: 0 });
}

// An ability score after its effects (base 10 when unset).
function getEffectiveAbilityScore(character, abilityId) {
  return getStatBreakdown(character, abilityId, character?.abilities?.[abilityId] ?? 10).total;
}

// Hit Point Maximum after its effects.
function getEffectiveHpMax(character) {
  return getStatBreakdown(character, 'hp-max', parseInt(character?.hp?.max, 10) || 0).total;
}

// The highest proficiency an effect grants in one thing, and who grants it:
// { level, labels }. Level 0 when none does.
function getEffectProficiency(character, refKind, id) {
  const hits = _getEffectsOfKind(character, 'prof').filter(e => e.refKind === refKind && e.id === id);
  return { level: Math.max(0, ...hits.map(e => e.level)), labels: [...new Set(hits.map(e => e.label))] };
}

// Every proficiency of one kind an effect grants: [{ id, name, level, labels }].
function getEffectProficiencies(character, refKind) {
  const byId = new Map();
  _getEffectsOfKind(character, 'prof')
    .filter(e => e.refKind === refKind)
    .forEach(e => {
      const entry = byId.get(e.id) ?? { id: e.id, name: getRefDisplayName(refKind, e.id), level: 0, labels: [] };
      entry.level = Math.max(entry.level, e.level);
      if (!entry.labels.includes(e.label)) entry.labels.push(e.label);
      byId.set(e.id, entry);
    });
  return [...byId.values()];
}

// Whether the character has an armor training, typed or granted.
function hasArmorTraining(character, armorId) {
  return !!character?.armorTraining?.[armorId] || getEffectProficiency(character, 'armor', armorId).level > 0;
}

// Spells a tag grants: [{ spellId, label, key }], one per spell, first grant wins.
function getGrantedSpellEntries(character) {
  const byId = new Map();
  _getEffectsOfKind(character, 'grant')
    .filter(e => e.refKind === 'spell')
    .forEach(e => {
      if (!byId.has(e.id)) byId.set(e.id, { spellId: e.id, label: e.label, key: e.key });
    });
  return [...byId.values()];
}

// Feats a tag grants, as feature-card rows keyed by their grant.
function getGrantedFeatRows(character) {
  return getCharacterEffects(character)
    .grantedSources.filter(s => s.row.isFeat)
    .map(s => s.row);
}

// Features and traits a tag grants, as feature-card rows (card scope 'grant').
function getGrantedFeatureRows(character) {
  return getCharacterEffects(character)
    .grantedSources.filter(s => !s.row.isFeat)
    .map(s => s.row);
}

// The saved state of one tag choice (see collectTagEffects()), or null when
// the character does not reach it.
function getTagChoiceState(character, key) {
  return getCharacterEffects(character).choices[key] ?? null;
}

// Keys of every reached tag choice not yet fully picked, or picked stale.
function getPendingTagChoiceKeys(character) {
  return Object.values(getCharacterEffects(character).choices)
    .filter(c => c.status !== 'made')
    .map(c => c.key);
}

// A class or subclass feature, or a species trait, by id; null when none has it.
function findFeatureById(id) {
  for (const c of getAllClasses()) {
    const own = c.features.find(f => f.id === id);
    if (own) return own;
    for (const sc of c.subclasses ?? []) {
      const sub = sc.features.find(f => f.id === id);
      if (sub) return sub;
    }
  }
  for (const s of getAllSpecies()) {
    const trait = s.traits.find(t => t.id === id);
    if (trait) return trait;
  }
  return null;
}

// ─── ITEM GRANTS ───
// The one effect written into real state. Each granted instance carries
// `grantedBy` (its effect key), so undoing the pick that gave it takes back
// exactly what is left of it; selling or dropping it is never an undo, and the
// ledger stops it being given again.

// Drops every item grant the character has reached but not yet been given into
// the stash. Only the owner's client grants. Returns whether anything was added.
function syncTagItemGrants() {
  if (!isLiveStateOwnCharacter() || isReadOnly()) return false;
  const ledger = state.character.grantLedger ?? {};
  const due = _getEffectsOfKind(state.character, 'grant').filter(
    e => e.refKind === 'item' && !ledger[e.key] && state.db[e.id] && !state.db[e.id].abstract,
  );
  if (!due.length) return false;

  const next = { ...ledger };
  due.forEach(e => {
    _addGrantedItem(e.id, e.count, e.key);
    next[e.key] = true;
  });
  state.character.grantLedger = next;
  renderAllItems();
  updateWeightDisplay();
  scheduleSaveAndSync();
  return true;
}

// Unplaced instances of a template, `count` units in all, never merged into an
// existing stack, so each one still says where it came from.
function _addGrantedItem(templateId, count, grantKey) {
  const template = state.db[templateId];
  const perStack = isStackable(template) ? getItemStackSize(template) : 1;
  for (let left = Math.max(1, count || 1); left > 0; left -= perStack) {
    const id = createInstanceId();
    state.instances[id] = {
      id,
      templateId,
      rotation: 0,
      row: null,
      col: null,
      stackCount: Math.min(perStack, left),
      containerId: null,
      grantedBy: grantKey,
    };
  }
}

// Undoes everything granted under `prefix` (a pick's option key, or a granted
// feat's card key): nested picks and their +1s, the items still carrying it, and
// its ledger entries. Does not commit; returns whether Strength may have moved.
function undoTagGrantsUnder(prefix) {
  let touchesStrength = false;
  Object.keys(state.character.featureChoices ?? {})
    .filter(k => isEffectKeyUnder(k, prefix))
    .forEach(k => {
      touchesStrength = clearFeatureChoice(k) || touchesStrength;
    });

  if (_removeGrantedItemsUnder(prefix)) {
    renderAllItems();
    updateWeightDisplay();
  }

  const ledger = { ...(state.character.grantLedger ?? {}) };
  Object.keys(ledger)
    .filter(k => isEffectKeyUnder(k, prefix))
    .forEach(k => delete ledger[k]);
  state.character.grantLedger = ledger;
  return touchesStrength;
}

// Takes granted instances under `prefix` out of the inventory, unequipping them;
// a granted container leaves its contents in the stash. Returns whether any went.
function _removeGrantedItemsUnder(prefix) {
  const doomed = Object.values(state.instances).filter(
    inst => inst.grantedBy && isEffectKeyUnder(inst.grantedBy, prefix),
  );
  doomed.forEach(inst => {
    Object.values(state.instances).forEach(other => {
      if (other.containerId !== inst.id) return;
      other.containerId = null;
      other.row = null;
      other.col = null;
    });
    if (state.containerGrids?.[inst.id]) delete state.containerGrids[inst.id];
    if (state.activeContainer === inst.id) {
      state.activeContainer = null;
      buildGrid();
    }
    Object.keys(state.equipped).forEach(slot => {
      if (state.equipped[slot] === inst.id) delete state.equipped[slot];
    });
    removeFromGrid(inst.id);
    delete state.instances[inst.id];
  });
  return doomed.length > 0;
}

// What granted an instance, for its details card: the source's label, 'a
// feature' when that source is no longer reached, or '' for an ordinary item.
function getItemGrantLabel(inst) {
  if (!inst?.grantedBy) return '';
  return _getEffectsOfKind(state.character, 'grant').find(e => e.key === inst.grantedBy)?.label ?? 'a feature';
}
