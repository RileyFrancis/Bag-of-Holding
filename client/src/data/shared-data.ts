// ─── shared-data.ts ───
// The repo's data/ files, imported from the one copy the web app also serves.
// Paths are relative because data/ sits outside this project (see metro.config.js).
import { buildDefaultGameData } from '@/core/game-data.ts';
import { buildItemCatalogue, type MagicItemRecord } from '@/core/item-catalogue.ts';

import classesFile from '../../../data/classes.json';
import featsFile from '../../../data/feats.json';
import itemsCsv from '../../../data/items.csv';
import magicItemsFile from '../../../data/magic-items.json';
import speciesFile from '../../../data/species.json';
import spellSlotsFile from '../../../data/spell-slots.json';
import spellsFile from '../../../data/spells.json';
import statusesFile from '../../../data/statuses.json';

// Every built-in item: items.csv rows, their variants, and the magic items.
export const DEFAULT_ITEM_CATALOGUE = buildItemCatalogue(itemsCsv, magicItemsFile.items as MagicItemRecord[]);

// The rules registries with no homebrew; addHomebrewToGameData() layers usable homebrew on top.
export const DEFAULT_GAME_DATA = buildDefaultGameData({
  classes: classesFile,
  species: speciesFile,
  feats: featsFile,
  spells: spellsFile,
  spellSlots: spellSlotsFile,
  statuses: statusesFile,
});
