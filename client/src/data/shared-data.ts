// ─── shared-data.ts ───
// The repo's data/ files, imported from the one copy the web app also serves.
// Path is relative because data/ sits outside this project (see metro.config.js).
import spellsFile from '../../../data/spells.json';

export type SpellRecord = (typeof spellsFile.spells)[number];

export const DEFAULT_SPELLS: readonly SpellRecord[] = spellsFile.spells;
