// ─── constants.ts ───
// Rules constants shared across core, ported from ../src/js/constants.js.
import type { Rarity } from './item-types.ts';

export const GRID_COLS = 15; // fixed column count of the main inventory

export const RARITY_ORDER: readonly Rarity[] = [
  'common',
  'uncommon',
  'rare',
  'very_rare',
  'legendary',
  'artifact',
  'special',
];

// Display names by rarity. Colours live in the theme, not here.
export const RARITY_LABELS: Record<Rarity, string> = {
  common: 'Common',
  uncommon: 'Uncommon',
  rare: 'Rare',
  very_rare: 'Very Rare',
  legendary: 'Legendary',
  artifact: 'Artifact',
  special: 'Special',
};

// Whether a string is one of the known rarity ids.
export function isRarity(value: string): value is Rarity {
  return (RARITY_ORDER as readonly string[]).includes(value);
}

// ─── CHARACTERS ───

export type AbilityId = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export const ABILITIES: readonly { id: AbilityId; label: string }[] = [
  { id: 'str', label: 'Strength' },
  { id: 'dex', label: 'Dexterity' },
  { id: 'con', label: 'Constitution' },
  { id: 'int', label: 'Intelligence' },
  { id: 'wis', label: 'Wisdom' },
  { id: 'cha', label: 'Charisma' },
];

export const ABILITY_SCORE_MAX = 30; // the highest an ability score goes, tags included
export const MAX_LEVEL = 20; // highest character and class level

// ─── HOMEBREW ───

export type HomebrewKind = 'class' | 'subclass' | 'species' | 'background' | 'feat' | 'item' | 'spell';

export const HOMEBREW_KINDS: readonly { id: HomebrewKind; label: string }[] = [
  { id: 'class', label: 'Class' },
  { id: 'subclass', label: 'Subclass' },
  { id: 'species', label: 'Species' },
  { id: 'background', label: 'Background' },
  { id: 'feat', label: 'Feat' },
  { id: 'item', label: 'Item' },
  { id: 'spell', label: 'Spell' },
];

// ─── SHEET AND CLASSES ───

// The eighteen skills, alphabetical as printed, each tied to its ability.
export const SKILLS = [
  { id: 'acrobatics', label: 'Acrobatics', ability: 'dex' },
  { id: 'animalHandling', label: 'Animal Handling', ability: 'wis' },
  { id: 'arcana', label: 'Arcana', ability: 'int' },
  { id: 'athletics', label: 'Athletics', ability: 'str' },
  { id: 'deception', label: 'Deception', ability: 'cha' },
  { id: 'history', label: 'History', ability: 'int' },
  { id: 'insight', label: 'Insight', ability: 'wis' },
  { id: 'intimidation', label: 'Intimidation', ability: 'cha' },
  { id: 'investigation', label: 'Investigation', ability: 'int' },
  { id: 'medicine', label: 'Medicine', ability: 'wis' },
  { id: 'nature', label: 'Nature', ability: 'int' },
  { id: 'perception', label: 'Perception', ability: 'wis' },
  { id: 'performance', label: 'Performance', ability: 'cha' },
  { id: 'persuasion', label: 'Persuasion', ability: 'cha' },
  { id: 'religion', label: 'Religion', ability: 'int' },
  { id: 'sleightOfHand', label: 'Sleight of Hand', ability: 'dex' },
  { id: 'stealth', label: 'Stealth', ability: 'dex' },
  { id: 'survival', label: 'Survival', ability: 'wis' },
] as const satisfies readonly { id: string; label: string; ability: AbilityId }[];

export type Skill = (typeof SKILLS)[number];
export type SkillId = Skill['id'];

// Three-state, not a checkbox: the 2024 rules keep expertise.
export const PROF_NONE = 0;
export const PROF_PROFICIENT = 1;
export const PROF_EXPERTISE = 2;

export const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];

export const HIT_DIE_SIZES = ['d6', 'd8', 'd10', 'd12'];

// How a class adds to the Multiclass Spellcaster table. "third" belongs only to a
// subclass (Eldritch Knight), since the class alone grants nothing.
export type ClassSpellcasting = 'none' | 'full' | 'half' | 'pact';
export type SubclassSpellcasting = 'none' | 'third';
export const CLASS_SPELLCASTING_TYPES: readonly ClassSpellcasting[] = ['none', 'full', 'half', 'pact'];
export const SUBCLASS_SPELLCASTING_TYPES: readonly SubclassSpellcasting[] = ['none', 'third'];
