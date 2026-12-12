// ─── feature-choices.ts ───
// The picks a class feature, species trait or feat asks for, what is still
// pending, and the edits that make or undo a pick. Ported from the root
// feature-choices.js, feats.js and the undo half of effects.js.
//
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
// An ASI or a feat's +1 writes into `abilities`, so a pick is dropped only
// through clearFeatureChoice(), which takes the points back off.
import { getClassEntries, type Abilities } from './character.ts';
import { ABILITIES, ABILITY_SCORE_MAX, type AbilityId } from './constants.ts';
import {
  getCharacterFeatRows,
  getEffectiveAbilityScore,
  getPendingTagChoiceKeys,
  hasArmorTraining,
  isEffectKeyUnder,
  removeGrantedItemsUnder,
  type GrantableSlot,
} from './effects.ts';
import {
  getFeatureCardKey,
  getOwnedClassFeatureRows,
  getOwnedSpeciesTraitRows,
  isSubclassChoicePending,
  type FeatureRow,
} from './features.ts';
import { FEAT_ARMOR_LABELS, findFeatById, type FeatDef, type GameData } from './game-data.ts';
import { getSpellChoiceShortfall, hasSpellcastingFeature, isSpellSheetEnabled } from './spell-slots.ts';
import { asRecord } from './untyped.ts';

// "You gain one of the following options" and "Choose one of the following".
const CHOICE_TRIGGER_RE = /\b(?:gain|choose|pick|select|learn)\s+one\s+of\s+the\s+following\b/i;
// A choice made at the table each time (Channel Divinity, Starry Form) is not a pick to save.
const CHOICE_PER_USE_RE = /\b(?:each time|whenever|when you|choosing which)\b/i;
// An option paragraph opens with its bold name, optionally as a list item.
const CHOICE_OPTION_RE = /^\s*(?:[-*]\s+)?\*\*(.+?)\*\*/;
const ASI_FEATURE_RE = /^ability score improvement$/i;
export const ASI_MAX_SCORE = 20; // an Ability Score Improvement never raises a score past this
// "You gain an Origin feat", "You take a Fighting Style feat", "a second Fighting Style feat".
const FEAT_GRANT_RE = /\b(?:gain|take)\b[^.]*?\b(origin|general|fighting style|epic boon) feat\b/i;
// "...an Epic Boon feat or another feat of your choice": the named category is only the suggestion.
const FEAT_GRANT_ANY_RE = /\banother feat of your choice\b/i;
const CHOICE_OPTION_CACHE_SIZE = 2000; // parsed descriptions kept; a feature's text never changes

export type FeatureChoice =
  | { kind: 'options'; options: string[] }
  | { kind: 'asi'; allowsFeat: boolean }
  | { kind: 'feat'; category: string; isAnyCategory: boolean }
  | { kind: 'increase'; abilities: AbilityId[]; max: number };

// ─── READING A FEATURE'S CHOICE ───

// Whether a feature or feat is the Ability Score Improvement, matched by name.
export function isAsiFeatureName(name: unknown): boolean {
  return ASI_FEATURE_RE.test(String(name ?? '').trim());
}

// What a feature asks the player to pick, or null when it asks for nothing.
export function getFeatureChoice(row: FeatureRow | null | undefined): FeatureChoice | null {
  const isAsi = isAsiFeatureName(row?.name);
  // A feat's prose is rules text, not a menu: "Choose one of the following
  // skills" is followed by the feat's next ***Benefit.***, not by options.
  if (row?.isFeat) {
    if (isAsi) return { kind: 'asi', allowsFeat: false };
    return row.abilityIncrease ? { kind: 'increase', ...row.abilityIncrease } : null;
  }
  if (row?.options?.length) return { kind: 'options', options: row.options };
  if (isAsi) return { kind: 'asi', allowsFeat: true };
  const grant = getDescriptionFeatGrant(row?.description);
  if (grant) return grant;
  const options = getDescriptionChoiceOptions(row?.description);
  return options.length >= 2 ? { kind: 'options', options } : null;
}

// The feat a description hands out, or null.
function getDescriptionFeatGrant(description: unknown): FeatureChoice | null {
  const text = String(description ?? '');
  const match = text.match(FEAT_GRANT_RE);
  if (!match) return null;
  return {
    kind: 'feat',
    category: match[1].toLowerCase().replace(/ /g, '-'), // 'fighting style' → 'fighting-style'
    isAnyCategory: FEAT_GRANT_ANY_RE.test(text),
  };
}

const choiceOptionCache = new Map<string, string[]>();

// The bold-named paragraphs that follow a "one of the following" sentence.
function getDescriptionChoiceOptions(description: unknown): string[] {
  const key = String(description ?? '');
  const hit = choiceOptionCache.get(key);
  if (hit) return hit;

  const blocks = key.split(/\n\s*\n/);
  const at = blocks.findIndex(b => CHOICE_TRIGGER_RE.test(b) && !CHOICE_PER_USE_RE.test(b));
  const options: string[] = [];
  if (at !== -1) {
    for (const block of blocks.slice(at + 1)) {
      const match = block.match(CHOICE_OPTION_RE);
      if (!match) break;
      options.push(match[1].trim().replace(/[.:]$/, ''));
    }
  }
  if (choiceOptionCache.size >= CHOICE_OPTION_CACHE_SIZE)
    choiceOptionCache.delete(choiceOptionCache.keys().next().value!);
  choiceOptionCache.set(key, options);
  return options;
}

// Whether an owned feature lets the character take Fighting Style feats.
export function hasFightingStyleFeature(character: unknown, data: GameData): boolean {
  return getOwnedClassFeatureRows(character, data).some(row => {
    const choice = getFeatureChoice(row);
    return choice?.kind === 'feat' && choice.category === 'fighting-style';
  });
}

function isKnownFeatPick(data: GameData, saved: unknown): boolean {
  const feat = asRecord(saved).feat;
  return typeof feat === 'string' && !!findFeatById(data, feat);
}

// Whether the saved pick still answers this choice (an option renamed in the data no longer does).
export function isFeatureChoiceMade(data: GameData, choice: FeatureChoice, saved: unknown): boolean {
  const pick = asRecord(saved);
  if (choice.kind === 'asi') return Array.isArray(pick.abilities) || pick.feat === true || isKnownFeatPick(data, saved);
  if (choice.kind === 'feat') return isKnownFeatPick(data, saved);
  if (choice.kind === 'increase') return Array.isArray(pick.abilities) && pick.abilities.length > 0;
  return typeof saved === 'string' && choice.options.includes(saved);
}

// ─── WHAT IS PENDING ───

// Keys of every reached pick not yet made: trait, feature and feat cards by card
// key, then homebrew tag choices by their own key.
export function getPendingFeatureChoiceKeys(character: unknown, data: GameData): string[] {
  const choices = asRecord(asRecord(character).featureChoices);
  const pending: string[] = [];
  const collect = (rows: FeatureRow[], scope: 'species' | 'class' | 'feat') =>
    rows.forEach(row => {
      const choice = getFeatureChoice(row);
      if (!choice) return;
      const key = getFeatureCardKey(row, scope);
      if (!isFeatureChoiceMade(data, choice, choices[key])) pending.push(key);
    });
  collect(getOwnedSpeciesTraitRows(character, data), 'species');
  collect(getOwnedClassFeatureRows(character, data), 'class');
  collect(getCharacterFeatRows(character, data), 'feat');
  pending.push(...getPendingTagChoiceKeys(character, data));
  return pending;
}

export type PendingChoice = { kind: 'subclass' } | { kind: 'feature'; key: string } | { kind: 'spells' };

// Every choice this character has reached and not made.
export function getPendingChoices(character: unknown, data: GameData): PendingChoice[] {
  if (!character) return [];
  const pending: PendingChoice[] = [];
  getClassEntries(character).forEach(entry => {
    if (isSubclassChoicePending(entry, data)) pending.push({ kind: 'subclass' });
  });
  getPendingFeatureChoiceKeys(character, data).forEach(key => pending.push({ kind: 'feature', key }));
  if (isSpellSheetEnabled(character)) {
    const shortfall = getSpellChoiceShortfall(character, data);
    if (shortfall.cantrips || shortfall.spells) pending.push({ kind: 'spells' });
  }
  return pending;
}

// Part of the feature sections' redraw signatures: a pick, or a change in who may pick.
export function getFeatureChoicesSignature(character: unknown, isReadOnly: boolean): string {
  return JSON.stringify(asRecord(character).featureChoices ?? {}) + (isReadOnly ? '·ro' : '');
}

// ─── ABILITY SCORE PICKS ───

// "+2 Wisdom" or "+1 Strength, +1 Constitution".
export function getAsiSummary(picks: string[]): string {
  const counts = new Map<string, number>();
  picks.forEach(id => counts.set(id, (counts.get(id) ?? 0) + 1));
  return [...counts].map(([id, n]) => `+${n} ${ABILITIES.find(a => a.id === id)?.label ?? id}`).join(', ');
}

// Why these two ASI picks cannot be applied, or '' when they can. Scores are
// read with effects, as the sheet shows them.
export function getAsiPickProblem(character: unknown, data: GameData, picks: string[]): string {
  if (picks.some(p => !p)) return 'Pick two scores first';
  const over = ABILITIES.find(
    a => getEffectiveAbilityScore(character, data, a.id) + picks.filter(p => p === a.id).length > ASI_MAX_SCORE,
  );
  return over ? `${over.label} can't go above ${ASI_MAX_SCORE}` : '';
}

// `abilities` with `step` added to each picked score, clamped to 0..30.
export function shiftAbilityScores(abilities: Abilities, picks: string[], step: number): Abilities {
  const next = { ...abilities };
  picks.forEach(id => {
    const key = id as AbilityId;
    next[key] = Math.max(0, Math.min(ABILITY_SCORE_MAX, (next[key] ?? 10) + step));
  });
  return next;
}

// ─── MAKING AND UNDOING A PICK ───

// An edit's result: the new slot, and whether Strength moved (the grid is sized by it).
export type ChoiceEdit = { slot: GrantableSlot; touchesStrength: boolean };

// The slot with one pick written (or, with `value` null, deleted) as is: no
// points are added or taken back.
export function writeFeatureChoice(slot: GrantableSlot, key: string, value: unknown): GrantableSlot {
  const choices = { ...(slot.character.featureChoices ?? {}) };
  if (value === null) delete choices[key];
  else choices[key] = value;
  return { ...slot, character: { ...slot.character, featureChoices: choices } };
}

// An ASI's or a feat's +1s: the scores raised and the pick saved together.
export function applyAbilityPicks(slot: GrantableSlot, key: string, picks: AbilityId[]): ChoiceEdit {
  const character = { ...slot.character, abilities: shiftAbilityScores(slot.character.abilities, picks, 1) };
  return {
    slot: writeFeatureChoice({ ...slot, character }, key, { abilities: picks }),
    touchesStrength: picks.includes('str'),
  };
}

// Takes back everything a pick wrote, then drops it: its +1s, and for a granted
// feat that feat's own picks and what its tags granted.
export function clearFeatureChoice(slot: GrantableSlot, key: string): ChoiceEdit {
  const saved = (slot.character.featureChoices ?? {})[key];
  if (saved === undefined) return { slot, touchesStrength: false };
  let next = slot;
  let touchesStrength = false;
  const pick = asRecord(saved);
  if (Array.isArray(pick.abilities)) {
    next = {
      ...next,
      character: { ...next.character, abilities: shiftAbilityScores(next.character.abilities, pick.abilities, -1) },
    };
    touchesStrength = pick.abilities.includes('str');
  }
  if (typeof pick.feat === 'string') {
    const undone = undoTagGrantsUnder(next, getFeatureCardKey({ id: key }, 'feat'));
    next = undone.slot;
    touchesStrength = undone.touchesStrength || touchesStrength;
  }
  return { slot: writeFeatureChoice(next, key, null), touchesStrength };
}

// Undoes everything granted under `prefix` (a pick's option key, or a granted
// feat's card key): nested picks and their +1s, the items still carrying it, and
// its ledger entries. Only undoing the pick removes granted items; selling one is not an undo.
export function undoTagGrantsUnder(slot: GrantableSlot, prefix: string): ChoiceEdit {
  let next = slot;
  let touchesStrength = false;
  Object.keys(slot.character.featureChoices ?? {})
    .filter(k => isEffectKeyUnder(k, prefix))
    .forEach(k => {
      const cleared = clearFeatureChoice(next, k);
      next = cleared.slot;
      touchesStrength = cleared.touchesStrength || touchesStrength;
    });

  next = removeGrantedItemsUnder(next, prefix) ?? next;

  const ledger = { ...(next.character.grantLedger ?? {}) };
  Object.keys(ledger)
    .filter(k => isEffectKeyUnder(k, prefix))
    .forEach(k => delete ledger[k]);
  return { slot: { ...next, character: { ...next.character, grantLedger: ledger } }, touchesStrength };
}

// Gives the feat as the grant of a card (replacing what that card granted
// before), or with no `grantKey` as a hand-added entry under `newFeatKey`.
export function takeFeat(slot: GrantableSlot, featId: string, grantKey: string | null, newFeatKey: string): ChoiceEdit {
  if (!grantKey) {
    const feats = [...(slot.character.feats ?? []), { key: newFeatKey, id: featId }];
    return { slot: { ...slot, character: { ...slot.character, feats } }, touchesStrength: false };
  }
  const cleared = clearFeatureChoice(slot, grantKey);
  return {
    slot: writeFeatureChoice(cleared.slot, grantKey, { feat: featId }),
    touchesStrength: cleared.touchesStrength,
  };
}

// Drops a hand-added feat with its +1, its tag picks, and anything those granted.
export function removeHandAddedFeat(slot: GrantableSlot, key: string): ChoiceEdit {
  const undone = undoTagGrantsUnder(slot, getFeatureCardKey({ id: key }, 'feat'));
  const feats = (undone.slot.character.feats ?? []).filter(e => e.key !== key);
  return {
    slot: { ...undone.slot, character: { ...undone.slot.character, feats } },
    touchesStrength: undone.touchesStrength,
  };
}

// A fresh hand-added feat key. Never reused, so a stale pick can't attach to a new feat.
export function createFeatKey(): string {
  return `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ─── FEAT PREREQUISITES ───

// Ids of the feats the character holds, counted, so a repeat can be refused.
export function getHeldFeatIds(character: unknown, data: GameData, ignoreGrantKey: string | null = null): string[] {
  return getCharacterFeatRows(character, data)
    .filter(row => row.id !== ignoreGrantKey)
    .map(row => row.featId!);
}

// Why the character cannot take this feat, or '' when they can.
export function getFeatPrerequisiteProblem(feat: FeatDef, character: unknown, data: GameData): string {
  const req = feat.requires;
  const level = parseInt(asRecord(character).level as string, 10) || 1;
  if (req.level && level < req.level) return `Needs level ${req.level}`;
  if (req.abilities.length) {
    const isMet = req.abilities.some(id => getEffectiveAbilityScore(character, data, id) >= req.abilityMin);
    if (!isMet) {
      const names = req.abilities.map(id => ABILITIES.find(a => a.id === id)?.label ?? id);
      return `Needs ${names.join(' or ')} ${req.abilityMin}+`;
    }
  }
  if (req.armor && !hasArmorTraining(character, data, req.armor)) {
    return `Needs ${FEAT_ARMOR_LABELS[req.armor]} Training`;
  }
  if (req.spellcasting && !hasSpellcastingFeature(character, data)) return 'Needs Spellcasting or Pact Magic';
  if (req.fightingStyle && !hasFightingStyleFeature(character, data)) return 'Needs the Fighting Style feature';
  return '';
}
