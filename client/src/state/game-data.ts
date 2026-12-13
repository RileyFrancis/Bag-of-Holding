// ─── game-data.ts ───
// The rules registries and item templates the character on screen is read
// against. Built-in data only until homebrew access is ported (stage 6/7), when
// usable homebrew is layered on here and nowhere else.
import type { GameData } from '@/core/game-data.ts';
import type { TemplateMap } from '@/core/inventory-grid.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import { createRefIndex, type RefIndex } from '@/core/refs.ts';
import { DEFAULT_GAME_DATA, DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';

const BUILT_IN_TEMPLATES: TemplateMap = Object.fromEntries(DEFAULT_ITEM_CATALOGUE.items.map(item => [item.id, item]));

// Keyed by the working copy's custom templates, which are replaced, never edited in place.
const templatesByDb = new WeakMap<Record<string, ItemTemplate>, TemplateMap>();
const refsByDb = new WeakMap<Record<string, ItemTemplate>, RefIndex>();

// The registries the sheet's rules read.
export function getGameData(): GameData {
  return DEFAULT_GAME_DATA;
}

// Every item template the working copy can use: the built-in ones with its custom ones laid over.
export function getItemTemplates(db: Record<string, ItemTemplate>): TemplateMap {
  let templates = templatesByDb.get(db);
  if (!templates) {
    templates = { ...BUILT_IN_TEMPLATES, ...db };
    templatesByDb.set(db, templates);
  }
  return templates;
}

// The ref lookups (`@spell:mending` → its name) for the working copy's data.
export function getRefIndex(db: Record<string, ItemTemplate>): RefIndex {
  let refs = refsByDb.get(db);
  if (!refs) {
    refs = createRefIndex({ data: getGameData(), templates: getItemTemplates(db) });
    refsByDb.set(db, refs);
  }
  return refs;
}
