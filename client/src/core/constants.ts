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
