// ─── tag-chips.ts ───
// What a homebrew tag, ref or broken tag says when drawn as a chip in a
// description, and what tapping an option of a tag choice does. Ported from the
// root tag-chips.js and tag-choices.js. A chip is plain data the renderer turns
// into text; tag text comes from other players, so it is never markup.
import { getTagChoiceState, type GrantableSlot, type TagChoiceState } from './effects.ts';
import { undoTagGrantsUnder, type ChoiceEdit } from './feature-choices.ts';
import type { GameData } from './game-data.ts';
import {
  getTagProblems,
  serializeTagNode,
  TAG_STAT_TARGETS,
  type InvalidNode,
  type RefNode,
  type TagNode,
  type TagValue,
} from './tags.ts';

// What one thing of each ref kind is called, for a missing ref's explanation.
export const REF_KIND_SINGULAR: Record<string, string> = {
  spell: 'Spell',
  feat: 'Feat',
  item: 'Item',
  class: 'Class',
  subclass: 'Subclass',
  species: 'Species',
  background: 'Background',
  feature: 'Feature',
  ability: 'Ability',
  skill: 'Skill',
  save: 'Saving Throw',
  armor: 'Armor Training',
  weapon: 'Weapon Proficiency',
  tool: 'Tool',
  language: 'Language',
  condition: 'Condition',
  'damage-type': 'Damage Type',
};

// One run of a chip: text, a nested chip, or a missing field's "?".
export type ChipPart = { type: 'text'; text: string } | { type: 'chip'; chip: TagChip } | { type: 'missing' };

// `kind` picks the look: a ref links to something, an effect does something, an
// invalid tag is the author's text that does nothing. `title` explains a problem.
export type TagChip = {
  kind: 'ref' | 'effect' | 'invalid';
  parts: ChipPart[];
  isMissing: boolean;
  hasProblems: boolean;
  title: string;
};

// Looks up a ref's current name; null when nothing by that id is enabled.
export type RefNameLookup = (kind: string, id: string) => string | null;

function text(value: string): ChipPart {
  return { type: 'text', text: value };
}

// The chip for one tag, ref or broken tag.
export function getTagChip(node: TagNode | RefNode | InvalidNode, lookUpRefName: RefNameLookup): TagChip {
  if (node.type === 'ref') return getRefChip(node, lookUpRefName);
  if (node.type === 'invalid') {
    return {
      kind: 'invalid',
      parts: [text(node.raw)],
      isMissing: false,
      hasProblems: true,
      title: `Not a working tag: ${node.error}`,
    };
  }
  return getEffectChip(node, lookUpRefName);
}

// A link to a thing in the app, showing its current name. A ref to something
// gone or not enabled shows its id, struck through.
function getRefChip(node: RefNode, lookUpRefName: RefNameLookup): TagChip {
  const name = lookUpRefName(node.kind, node.id);
  const kindName = (REF_KIND_SINGULAR[node.kind] ?? node.kind).toLowerCase();
  return {
    kind: 'ref',
    parts: [text(name ?? node.id)],
    isMissing: name === null,
    hasProblems: false,
    title: name === null ? `Not found: no ${kindName} “${node.id}” is enabled here` : '',
  };
}

// "+1 Strength", "Gain Mending", "Expertise in Arcana", "Choose 1: … or …".
function getEffectChip(node: TagNode, lookUpRefName: RefNameLookup): TagChip {
  const f = node.fields;
  const value = (v: TagValue | undefined) => getValueParts(v, lookUpRefName);
  let parts: ChipPart[] = [];
  switch (node.name) {
    case 'stat':
      parts = [text(getStatChipText(node))];
      break;
    case 'grant':
      parts = getGrantParts(node, lookUpRefName);
      break;
    case 'prof':
      parts = [text(fieldValue(f.level) === 'expertise' ? 'Expertise in ' : 'Proficiency in '), ...value(f.what)];
      break;
    case 'choice':
      parts = getChoiceParts(node, lookUpRefName);
      break;
  }
  const problems = getTagProblems(node);
  return {
    kind: 'effect',
    parts,
    isMissing: false,
    hasProblems: problems.length > 0,
    title: problems.map(p => p.message).join('\n'),
  };
}

function fieldValue(v: TagValue | undefined): unknown {
  return v && 'value' in v ? v.value : undefined;
}

// A field value as chip parts: a ref or tag gets its own chip, a missing one a "?".
function getValueParts(v: TagValue | undefined, lookUpRefName: RefNameLookup): ChipPart[] {
  if (!v) return [{ type: 'missing' }];
  if (v.type === 'ref' || v.type === 'tag') return [{ type: 'chip', chip: getTagChip(v, lookUpRefName) }];
  return [text(serializeTagNode(v))];
}

function getStatChipText(node: TagNode): string {
  const f = node.fields;
  const label = TAG_STAT_TARGETS.find(t => t.id === fieldValue(f.stat))?.label ?? '?';
  const amount = typeof fieldValue(f.value) === 'number' ? (fieldValue(f.value) as number) : null;
  const max = typeof fieldValue(f.max) === 'number' ? ` (max ${fieldValue(f.max) as number})` : '';
  if (fieldValue(f.op) === 'set') return `${label} becomes ${amount ?? '?'}${max}`;
  if (amount === null) return `${fieldValue(f.op) === 'subtract' ? '−' : '+'}? ${label}${max}`;
  const signed = fieldValue(f.op) === 'subtract' ? -amount : amount;
  return `${signed < 0 ? '−' : '+'}${Math.abs(signed)} ${label}${max}`;
}

function getGrantParts(node: TagNode, lookUpRefName: RefNameLookup): ChipPart[] {
  const f = node.fields;
  const count = fieldValue(f.count);
  const parts: ChipPart[] = [text('Gain '), ...(typeof count === 'number' && count > 1 ? [text(`${count} × `)] : [])];
  parts.push(...getValueParts(f.what, lookUpRefName));
  const extras: string[] = [];
  if (fieldValue(f.prepared) === 'always') extras.push('always prepared');
  if (fieldValue(f.prepared) === 'known') extras.push('known');
  const uses = fieldValue(f.uses);
  if (typeof uses === 'number') extras.push(`${uses} use${uses === 1 ? '' : 's'}`);
  if (extras.length) parts.push(text(` (${extras.join(', ')})`));
  return parts;
}

// "Choose 1: +1 Strength or +1 Dexterity". An owned card swaps it for a picker.
function getChoiceParts(node: TagNode, lookUpRefName: RefNameLookup): ChipPart[] {
  const count = fieldValue(node.fields.count);
  const optionsField = node.fields.options;
  const options = optionsField?.type === 'list' ? optionsField.items : [];
  const parts: ChipPart[] = [text(`Choose ${typeof count === 'number' ? count : '?'}:`), text(' ')];
  if (!options.length) return [...parts, { type: 'missing' }];
  const separator = count === 1 ? ' or ' : ', ';
  options.forEach((option, i) => {
    if (i) parts.push(text(separator));
    parts.push(...getValueParts(option, lookUpRefName));
  });
  return parts;
}

// A chip's words run together, as a screen reader or a test reads it.
export function getTagChipText(chip: TagChip): string {
  return chip.parts
    .map(part => (part.type === 'text' ? part.text : part.type === 'missing' ? '?' : getTagChipText(part.chip)))
    .join('');
}

// ─── TAG CHOICES ───

// "Choose 1", "Choose 2 (1 left)", "Chosen".
export function getTagChoiceHeadText(choice: TagChoiceState): string {
  if (choice.status === 'made') return 'Chosen';
  const needed = Math.min(choice.count, choice.optionCount);
  const left = needed - choice.picks.length;
  return left < needed ? `Choose ${needed} (${left} left)` : `Choose ${needed}`;
}

// What tapping option `index` does to a choice: the new picks, and `undone`, the
// options leaving the set (whose grants must be taken back). Null when the tap
// does nothing (a full set of several). `savedPicks` is what is stored now,
// which for a stale choice is every pick to drop.
export function getNextTagChoicePicks(
  choice: TagChoiceState,
  savedPicks: unknown,
  index: number,
): { picks: number[]; undone: number[] } | null {
  // A stale pick answered a different list, so it all goes before starting over.
  const undone =
    choice.status === 'stale' && Array.isArray(savedPicks)
      ? savedPicks.filter((j): j is number => Number.isInteger(j))
      : [];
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

// Whether an option button can be tapped: one pick swaps on a tap, but a full
// set of several must drop one first.
export function canPickTagChoiceOption(choice: TagChoiceState, index: number): boolean {
  const isPicked = choice.picks.includes(index);
  return isPicked || choice.picks.length < choice.count || choice.count <= 1;
}

// Picks or un-picks option `index` of the choice at `key`, taking back whatever
// an option leaving the set had granted. Null when the tap changes nothing.
export function applyTagChoicePick(slot: GrantableSlot, data: GameData, key: string, index: number): ChoiceEdit | null {
  const choice = getTagChoiceState(slot.character, data, key);
  if (!choice) return null;
  const saved = (slot.character.featureChoices ?? {})[key] as { picks?: unknown } | undefined;
  const next = getNextTagChoicePicks(choice, saved?.picks, index);
  if (!next) return null;

  let edited = slot;
  let touchesStrength = false;
  next.undone.forEach(j => {
    const undone = undoTagGrantsUnder(edited, `${key}.${j}`);
    edited = undone.slot;
    touchesStrength = undone.touchesStrength || touchesStrength;
  });

  const choices = { ...(edited.character.featureChoices ?? {}) };
  if (next.picks.length) choices[key] = { picks: next.picks, fp: choice.fp };
  else delete choices[key];
  return { slot: { ...edited, character: { ...edited.character, featureChoices: choices } }, touchesStrength };
}
