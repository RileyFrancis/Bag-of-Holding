// ─── effects.ts ───
// What homebrew tags do to a character, worked out from what it owns. Ported
// from the root effects.js.
//
// Every owned source (species traits, class features at level, feats, a homebrew
// background) is parsed for tags, each `/choice` is resolved against the saved
// picks, and the result is a flat list of effects. Effects are derived, NEVER
// saved, so losing a level, changing a pick or disabling homebrew undoes itself.
// Items are the one exception: an item grant drops into the stash once, and
// `character.grantLedger[key]` records that it was given.
//
// Keys. A tag's key is its card key plus its child index in the description
// (`class:hb_x:0`); option j of a choice adds `.j` (`class:hb_x:0.2`). A choice
// is saved in `featureChoices` under its own key as { picks: [j…], fp }, where
// `fp` fingerprints its count and options, so editing the homebrew turns an old
// pick stale instead of silently pointing at a different option. A feat granted
// by a tag gets the card key `feat:<grant key>`, a feature `grant:<grant key>`.
import { getClassEntries } from './character.ts';
import { ABILITIES, ABILITY_SCORE_MAX, PROF_EXPERTISE, PROF_PROFICIENT, type AbilityId } from './constants.ts';
import {
  buildFeatRow,
  getFeatureCardKey,
  getOwnedClassFeatureRows,
  getOwnedSpeciesTraitRows,
  getPickedFeatRows,
  type FeatureRow,
} from './features.ts';
import { findFeatById, findFeatureById, type BackgroundDef, type GameData } from './game-data.ts';
import { getHighestInstanceNumber, formatInstanceId } from './inventory-grid.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import type { CharacterSlot } from './save-payload.ts';
import { getItemStackSize, isStackable } from './stacking.ts';
import {
  TAG_PROF_REF_KINDS,
  getTagProblems,
  hasTagSyntax,
  parseTagString,
  serializeTagNode,
  type TagDoc,
  type TagNode,
} from './tags.ts';
import { asRecord } from './untyped.ts';

export const EFFECT_MAX_SOURCES = 200; // sources walked per character, granted ones included
const EFFECT_MEMO_SIZE = 4; // characters remembered per registry (yours, plus whoever is on screen)
const EFFECT_DOC_CACHE_SIZE = 2000; // parsed descriptions kept; a description never changes in place

// Card key prefixes a granted feat or feature adds in front of its grant key.
const GRANTED_CARD_PREFIX_RE = /^(?:feat|grant):/;

// ─── SHAPES ───

type EffectBase = { key: string; label: string; cardKey: string };
export type StatEffect = EffectBase & { kind: 'stat'; stat: string; op: string; value: number; max: number | null };
export type ProfEffect = EffectBase & { kind: 'prof'; refKind: string; id: string; level: number };
export type GrantEffect = EffectBase & {
  kind: 'grant';
  refKind: string;
  id: string;
  prepared: string | null;
  uses: number | null;
  count: number;
};
export type Effect = StatEffect | ProfEffect | GrantEffect;

export type ChoiceStatus = 'open' | 'partial' | 'made' | 'stale';
export type TagChoiceState = {
  key: string;
  cardKey: string;
  count: number;
  optionCount: number;
  picks: number[];
  fp: string;
  status: ChoiceStatus;
};

// A walk source. `chain` is what granted it, so a feat granting itself stops at once.
export type EffectSource = {
  cardKey: string;
  label: string;
  description: string;
  row?: FeatureRow;
  chain?: string[];
};

export type EffectsReport = {
  effects: Effect[];
  choices: Record<string, TagChoiceState>;
  grantedSources: EffectSource[];
};

// Returns a further source for a granted feat or feature, or null.
export type GrantedSourceLookup = (effect: GrantEffect, parent: EffectSource) => EffectSource | null;

// ─── THE PURE WALK ───

const effectDocCache = new Map<string, TagDoc>();

// A description's tag tree, parsed once per distinct string.
export function getParsedTagDoc(description: unknown): TagDoc {
  const text = String(description ?? '');
  if (!hasTagSyntax(text)) return { type: 'doc', children: [] };
  let doc = effectDocCache.get(text);
  if (!doc) {
    doc = parseTagString(text);
    if (effectDocCache.size >= EFFECT_DOC_CACHE_SIZE) effectDocCache.delete(effectDocCache.keys().next().value!);
    effectDocCache.set(text, doc);
  }
  return doc;
}

// Walks `sources` against the saved picks, then each feat or feature a grant
// brings, up to EFFECT_MAX_SOURCES sources.
export function collectTagEffects(
  sources: EffectSource[],
  featureChoices: unknown,
  getGrantedSource: GrantedSourceLookup = () => null,
): EffectsReport {
  const report: EffectsReport = { effects: [], choices: {}, grantedSources: [] };
  const queue = [...sources];
  const seen = new Set<string>();
  while (queue.length && seen.size < EFFECT_MAX_SOURCES) {
    const source = queue.shift();
    if (!source?.cardKey || seen.has(source.cardKey)) continue;
    seen.add(source.cardKey);

    const before = report.effects.length;
    getParsedTagDoc(source.description).children.forEach((node, i) => {
      if (node.type === 'tag') collectFromTag(node, `${source.cardKey}:${i}`, source, featureChoices, report);
    });

    // A granted feat or feature is a source of its own, walked after this one.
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

function readValue(node: unknown): unknown {
  return asRecord(node).value;
}

// One tag at `key`. A tag with any problem does nothing, so a half-built one can
// neither apply nor be picked.
function collectFromTag(
  node: TagNode,
  key: string,
  source: EffectSource,
  featureChoices: unknown,
  report: EffectsReport,
): void {
  if (getTagProblems(node).length) return;
  const f = node.fields;
  const base = { key, label: source.label, cardKey: source.cardKey };
  const what = asRecord(f.what);
  switch (node.name) {
    case 'stat':
      report.effects.push({
        ...base,
        kind: 'stat',
        stat: readValue(f.stat) as string,
        op: readValue(f.op) as string,
        value: readValue(f.value) as number,
        max: (readValue(f.max) as number | undefined) ?? null,
      });
      return;
    case 'prof':
      report.effects.push({
        ...base,
        kind: 'prof',
        refKind: what.kind as string,
        id: what.id as string,
        level: readValue(f.level) === 'expertise' ? PROF_EXPERTISE : PROF_PROFICIENT,
      });
      return;
    case 'grant':
      report.effects.push({
        ...base,
        kind: 'grant',
        refKind: what.kind as string,
        id: what.id as string,
        prepared: (readValue(f.prepared) as string | undefined) ?? null,
        uses: (readValue(f.uses) as number | undefined) ?? null,
        count: (readValue(f.count) as number | undefined) ?? 1,
      });
      return;
    case 'choice':
      collectFromChoice(node, key, source, featureChoices, report);
  }
}

function collectFromChoice(
  node: TagNode,
  key: string,
  source: EffectSource,
  featureChoices: unknown,
  report: EffectsReport,
): void {
  const count = readValue(node.fields.count) as number;
  const options = (node.fields.options as { items: TagNode['fields'][string][] }).items;
  const fp = getTagChoiceFingerprint(node);
  const saved = asRecord(featureChoices)[key];
  const choice: TagChoiceState = {
    key,
    cardKey: source.cardKey,
    count,
    optionCount: options.length,
    picks: [],
    fp,
    status: 'open',
  };
  report.choices[key] = choice;
  if (saved === undefined || saved === null) return;
  const savedPick = asRecord(saved);
  if (savedPick.fp !== fp || !Array.isArray(savedPick.picks)) {
    choice.status = 'stale';
    return;
  }

  choice.picks = [...new Set(savedPick.picks as unknown[])]
    .filter((j): j is number => Number.isInteger(j) && (j as number) >= 0 && (j as number) < options.length)
    .slice(0, count);
  choice.status =
    choice.picks.length >= Math.min(count, options.length) ? 'made' : choice.picks.length ? 'partial' : 'open';

  choice.picks.forEach(j => {
    const option = options[j]!;
    const optionKey = `${key}.${j}`;
    if (option.type === 'tag') {
      collectFromTag(option, optionKey, source, featureChoices, report);
      return;
    }
    if (option.type !== 'ref') return;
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
export function getTagChoiceFingerprint(choiceNode: TagNode): string {
  const text = `${readValue(choiceNode.fields.count)}|${serializeTagNode(choiceNode.fields.options)}`;
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

// Whether `key` is `prefix` or lies under it: an option of it, a tag nested in
// it, or a card (or that card's tags) a grant under it brought.
export function isEffectKeyUnder(key: unknown, prefix: string): boolean {
  let s = String(key);
  for (;;) {
    if (s === prefix || s.startsWith(prefix + '.') || s.startsWith(prefix + ':')) return true;
    const m = GRANTED_CARD_PREFIX_RE.exec(s);
    if (!m) return false;
    s = s.slice(m[0].length);
  }
}

export type StatBreakdown = { base: number; total: number; lines: string[] };

// The stat's value after its effects: adds and subtracts first (an add with a
// `max` never takes the value past it, nor pulls it back down), then sets, which
// only ever raise ("your Strength becomes 19" does nothing at 20).
export function applyStatEffects(
  base: number,
  effects: Pick<StatEffect, 'op' | 'value' | 'max' | 'label'>[],
  { min = -Infinity, max = Infinity } = {},
): StatBreakdown {
  let total = base;
  const lines: string[] = [];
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
export function getCharacterEffectSources(character: unknown, data: GameData): EffectSource[] {
  const sources: EffectSource[] = [];
  getOwnedSpeciesTraitRows(character, data).forEach(row =>
    sources.push({ cardKey: getFeatureCardKey(row, 'species'), label: row.name, description: row.description }),
  );
  getOwnedClassFeatureRows(character, data).forEach(row =>
    sources.push({
      cardKey: getFeatureCardKey(row, 'class'),
      label: `${row.name} (${row.subclassName ?? row.className} ${row.level})`,
      description: row.description,
    }),
  );
  getPickedFeatRows(character, data).forEach(row =>
    sources.push({ cardKey: getFeatureCardKey(row, 'feat'), label: row.name, description: row.description }),
  );
  const background = findHomebrewBackground(character, data);
  if (background) {
    sources.push({
      cardKey: `background:${background.id}`,
      label: background.name,
      description: background.description,
    });
  }
  return sources;
}

// The usable homebrew background the character's free-text background names, or null.
function findHomebrewBackground(character: unknown, data: GameData): BackgroundDef | null {
  const key = String(asRecord(character).background ?? '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  return (
    data.backgrounds.find(
      b =>
        String(b.name ?? '')
          .trim()
          .toLowerCase() === key || b.id === key,
    ) ?? null
  );
}

// A granted feat or feature as a source carrying its card row, or null when it is gone.
function getGrantedEffectSource(data: GameData, effect: GrantEffect, parent: EffectSource): EffectSource | null {
  if (effect.refKind === 'feat') {
    const feat = findFeatById(data, effect.id);
    if (!feat) return null;
    const row = buildFeatRow(feat, effect.key, `Granted by ${parent.label}`);
    return { cardKey: getFeatureCardKey(row, 'feat'), label: feat.name, description: row.description, row };
  }
  const feature = findFeatureById(data, effect.id);
  if (!feature) return null;
  const row: FeatureRow = {
    ...feature,
    id: effect.key,
    owned: true,
    isTagGranted: true,
    tag: `Granted by ${parent.label}`,
  };
  return { cardKey: getFeatureCardKey(row, 'grant'), label: feature.name, description: row.description, row };
}

// What the effects depend on, besides the registries. Part of every redraw gate
// that shows them, together with whatever names the usable homebrew.
export function getEffectsSignature(character: unknown): string {
  const c = asRecord(character);
  return JSON.stringify([
    c.id,
    getClassEntries(c).map(e => [e.name, e.level, e.subclass]),
    c.level,
    c.race,
    c.background,
    c.feats ?? [],
    c.featureChoices ?? {},
  ]);
}

const effectsMemo = new WeakMap<GameData, Map<string, EffectsReport>>();

// What a character's tags add up to. Memoised per registry on everything the walk reads.
export function getCharacterEffects(character: unknown, data: GameData): EffectsReport {
  if (!character) return { effects: [], choices: {}, grantedSources: [] };
  let memo = effectsMemo.get(data);
  if (!memo) {
    memo = new Map();
    effectsMemo.set(data, memo);
  }
  const sig = getEffectsSignature(character);
  const hit = memo.get(sig);
  if (hit) return hit;
  const report = collectTagEffects(
    getCharacterEffectSources(character, data),
    asRecord(character).featureChoices,
    (effect, parent) => getGrantedEffectSource(data, effect, parent),
  );
  if (memo.size >= EFFECT_MEMO_SIZE) memo.delete(memo.keys().next().value!);
  memo.set(sig, report);
  return report;
}

// ─── READING THE EFFECTS ───

function getEffectsOfKind<K extends Effect['kind']>(
  character: unknown,
  data: GameData,
  kind: K,
): Extract<Effect, { kind: K }>[] {
  return getCharacterEffects(character, data).effects.filter((e): e is Extract<Effect, { kind: K }> => e.kind === kind);
}

// A stat after its effects. `base` is the sheet's own value.
export function getStatBreakdown(character: unknown, data: GameData, statId: string, base: number): StatBreakdown {
  const isAbility = ABILITIES.some(a => a.id === statId);
  const effects = getEffectsOfKind(character, data, 'stat').filter(e => e.stat === statId);
  return applyStatEffects(base, effects, isAbility ? { min: 0, max: ABILITY_SCORE_MAX } : { min: 0 });
}

// An ability score after its effects (base 10 when unset). Read scores through
// this, never off `abilities`.
export function getEffectiveAbilityScore(character: unknown, data: GameData, abilityId: AbilityId): number {
  const base = asRecord(asRecord(character).abilities)[abilityId] as number | undefined;
  return getStatBreakdown(character, data, abilityId, base ?? 10).total;
}

// Hit Point Maximum after its effects.
export function getEffectiveHpMax(character: unknown, data: GameData): number {
  const max = parseInt(asRecord(asRecord(character).hp).max as string, 10) || 0;
  return getStatBreakdown(character, data, 'hp-max', max).total;
}

// The highest proficiency an effect grants in one thing (0 when none), and who grants it.
export function getEffectProficiency(
  character: unknown,
  data: GameData,
  refKind: string,
  id: string,
): { level: number; labels: string[] } {
  const hits = getEffectsOfKind(character, data, 'prof').filter(e => e.refKind === refKind && e.id === id);
  return { level: Math.max(0, ...hits.map(e => e.level)), labels: [...new Set(hits.map(e => e.label))] };
}

// Every proficiency of one kind an effect grants. `getName` turns a ref id into
// its display name (see refs.ts).
export function getEffectProficiencies(
  character: unknown,
  data: GameData,
  refKind: string,
  getName: (refKind: string, id: string) => string,
): { id: string; name: string; level: number; labels: string[] }[] {
  const byId = new Map<string, { id: string; name: string; level: number; labels: string[] }>();
  getEffectsOfKind(character, data, 'prof')
    .filter(e => e.refKind === refKind)
    .forEach(e => {
      const entry = byId.get(e.id) ?? { id: e.id, name: getName(refKind, e.id), level: 0, labels: [] };
      entry.level = Math.max(entry.level, e.level);
      if (!entry.labels.includes(e.label)) entry.labels.push(e.label);
      byId.set(e.id, entry);
    });
  return [...byId.values()];
}

// Whether the character has an armor training, typed or granted.
export function hasArmorTraining(character: unknown, data: GameData, armorId: string): boolean {
  return (
    !!asRecord(asRecord(character).armorTraining)[armorId] ||
    getEffectProficiency(character, data, 'armor', armorId).level > 0
  );
}

// Spells a tag grants, one per spell, first grant wins.
export function getGrantedSpellEntries(
  character: unknown,
  data: GameData,
): { spellId: string; label: string; key: string }[] {
  const byId = new Map<string, { spellId: string; label: string; key: string }>();
  getEffectsOfKind(character, data, 'grant')
    .filter(e => e.refKind === 'spell')
    .forEach(e => {
      if (!byId.has(e.id)) byId.set(e.id, { spellId: e.id, label: e.label, key: e.key });
    });
  return [...byId.values()];
}

// Feats a tag grants, as feature-card rows keyed by their grant.
export function getGrantedFeatRows(character: unknown, data: GameData): FeatureRow[] {
  return getCharacterEffects(character, data)
    .grantedSources.filter(s => s.row?.isFeat)
    .map(s => s.row!);
}

// Features and traits a tag grants, as feature-card rows (card scope 'grant').
export function getGrantedFeatureRows(character: unknown, data: GameData): FeatureRow[] {
  return getCharacterEffects(character, data)
    .grantedSources.filter(s => !s.row?.isFeat)
    .map(s => s.row!);
}

// Every feat the character holds: picked or added by hand, then tag-granted.
export function getCharacterFeatRows(character: unknown, data: GameData): FeatureRow[] {
  return [...getPickedFeatRows(character, data), ...getGrantedFeatRows(character, data)];
}

// The saved state of one tag choice, or null when the character does not reach it.
export function getTagChoiceState(character: unknown, data: GameData, key: string): TagChoiceState | null {
  return getCharacterEffects(character, data).choices[key] ?? null;
}

// Keys of every reached tag choice not yet fully picked, or picked stale.
export function getPendingTagChoiceKeys(character: unknown, data: GameData): string[] {
  return Object.values(getCharacterEffects(character, data).choices)
    .filter(c => c.status !== 'made')
    .map(c => c.key);
}

// ─── ITEM GRANTS ───
// The one effect written into real state. Each granted instance carries
// `grantedBy` (its effect key), so undoing the pick that gave it takes back
// exactly what is left of it; selling or dropping it is never an undo, and the
// ledger stops it being given again.

// The slot fields an item grant or undo rewrites.
export type GrantableSlot = Pick<CharacterSlot, 'character' | 'instances' | 'equipped'>;

// Item grants the character has reached but not yet been given. An `abstract`
// family header is never given.
export function getDueItemGrants(
  character: unknown,
  data: GameData,
  templates: Record<string, ItemTemplate>,
): GrantEffect[] {
  const ledger = asRecord(asRecord(character).grantLedger);
  return getEffectsOfKind(character, data, 'grant').filter(
    e => e.refKind === 'item' && !ledger[e.key] && Object.hasOwn(templates, e.id) && !templates[e.id].abstract,
  );
}

// The slot with every due item grant dropped into the stash and written to the
// ledger, or null when nothing is due. Only the owner's client grants.
export function applyDueItemGrants(
  slot: GrantableSlot,
  data: GameData,
  templates: Record<string, ItemTemplate>,
): GrantableSlot | null {
  const due = getDueItemGrants(slot.character, data, templates);
  if (!due.length) return null;

  const instances = { ...slot.instances };
  let nextNumber = getHighestInstanceNumber(instances) + 1;
  const ledger = { ...(slot.character.grantLedger ?? {}) };
  due.forEach(e => {
    createGrantedInstances(templates[e.id], e.count, e.key, () => formatInstanceId(nextNumber++)).forEach(inst => {
      instances[inst.id] = inst;
    });
    ledger[e.key] = true;
  });
  return { ...slot, character: { ...slot.character, grantLedger: ledger }, instances };
}

// Unplaced instances of a template, `count` units in all, never merged into an
// existing stack, so each one still says where it came from.
export function createGrantedInstances(
  template: ItemTemplate,
  count: number,
  grantKey: string,
  createInstanceId: () => string,
): ItemInstance[] {
  const perStack = isStackable(template) ? getItemStackSize(template) : 1;
  const out: ItemInstance[] = [];
  for (let left = Math.max(1, count || 1); left > 0; left -= perStack) {
    out.push({
      id: createInstanceId(),
      templateId: template.id,
      rotation: 0,
      row: null,
      col: null,
      stackCount: Math.min(perStack, left),
      containerId: null,
      grantedBy: grantKey,
    });
  }
  return out;
}

// The slot without the granted instances under `prefix`, unequipped; a granted
// container leaves its contents in the stash. Returns null when none went. The
// container grids are rebuilt from the instances, so they need no edit here.
export function removeGrantedItemsUnder(slot: GrantableSlot, prefix: string): GrantableSlot | null {
  const doomed = Object.values(slot.instances).filter(
    inst => inst.grantedBy && isEffectKeyUnder(inst.grantedBy, prefix),
  );
  if (!doomed.length) return null;
  const doomedIds = new Set(doomed.map(inst => inst.id));

  const instances: Record<string, ItemInstance> = {};
  Object.values(slot.instances).forEach(inst => {
    if (doomedIds.has(inst.id)) return;
    instances[inst.id] =
      inst.containerId && doomedIds.has(inst.containerId) ? { ...inst, containerId: null, row: null, col: null } : inst;
  });
  const equipped = Object.fromEntries(Object.entries(slot.equipped).filter(([, id]) => !(id && doomedIds.has(id))));
  return { ...slot, instances, equipped };
}

// What granted an instance, for its details card: the source's label, 'a
// feature' when that source is no longer reached, or '' for an ordinary item.
export function getItemGrantLabel(inst: ItemInstance | null | undefined, character: unknown, data: GameData): string {
  if (!inst?.grantedBy) return '';
  return getEffectsOfKind(character, data, 'grant').find(e => e.key === inst.grantedBy)?.label ?? 'a feature';
}
