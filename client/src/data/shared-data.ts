// ─── shared-data.ts ───
// The repo's data/ files, imported from the one copy the web app also serves.
// Paths are relative because data/ sits outside this project (see metro.config.js).
import { buildItemCatalogue, type MagicItemRecord } from '@/core/item-catalogue.ts';

import itemsCsv from '../../../data/items.csv';
import magicItemsFile from '../../../data/magic-items.json';
import spellsFile from '../../../data/spells.json';

export type SpellRecord = (typeof spellsFile.spells)[number];

export const DEFAULT_SPELLS: readonly SpellRecord[] = spellsFile.spells;

// Every built-in item: items.csv rows, their variants, and the magic items.
export const DEFAULT_ITEM_CATALOGUE = buildItemCatalogue(itemsCsv, magicItemsFile.items as MagicItemRecord[]);
