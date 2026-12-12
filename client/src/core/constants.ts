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
