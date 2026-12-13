// ─── game-data.ts ───
// The rules registries and item templates the character on screen is read
// against: the built-in data with usable homebrew layered on, here and nowhere else.
import { addHomebrewToGameData, type GameData } from '@/core/game-data.ts';
import { getUsableHomebrew } from '@/core/homebrew-access.ts';
import type { HomebrewEntry } from '@/core/homebrew.ts';
import type { TemplateMap } from '@/core/inventory-grid.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import { createRefIndex, type RefIndex } from '@/core/refs.ts';
import { DEFAULT_GAME_DATA, DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';

import { useAppStore, type AppStore } from './app-store';

const BUILT_IN_TEMPLATES: TemplateMap = Object.fromEntries(DEFAULT_ITEM_CATALOGUE.items.map(item => [item.id, item]));

// Keyed by the working copy's custom templates, which are replaced, never edited in place.
const templatesByDb = new WeakMap<Record<string, ItemTemplate>, TemplateMap>();
// Keyed by the registries too, since usable homebrew changes them.
const refsByData = new WeakMap<GameData, WeakMap<Record<string, ItemTemplate>, RefIndex>>();

// What usable homebrew depends on. Store slices are replaced, never edited in place,
// so the same objects mean the same answer.
function getUsableInputs(state: AppStore): unknown[] {
  return [
    state.characters,
    state.activeCharacterId,
    state.homebrew,
    state.campaigns,
    state.party,
    state.db,
    state.instances,
    state.auth.user?.uid ?? null,
  ];
}

let usableMemo: { inputs: unknown[]; list: HomebrewEntry[] } | null = null;
let gameDataMemo: { signature: string; data: GameData } = { signature: '[]', data: DEFAULT_GAME_DATA };

// The homebrew entries usable on the sheet on screen.
export function getUsableHomebrewNow(): HomebrewEntry[] {
  const state = useAppStore.getState();
  const inputs = getUsableInputs(state);
  if (usableMemo && inputs.every((value, i) => value === usableMemo?.inputs[i])) return usableMemo.list;
  const list = getUsableHomebrew(state, DEFAULT_ITEM_CATALOGUE.ids, state.auth.user?.uid ?? null);
  usableMemo = { inputs, list };
  return list;
}

// The registries the sheet's rules read. The same object comes back until the
// usable homebrew (items aside, which live in the working copy's `db`) changes.
export function getGameData(): GameData {
  const rules = getUsableHomebrewNow().filter(entry => entry.kind !== 'item');
  const signature = JSON.stringify(rules);
  if (signature !== gameDataMemo.signature) {
    gameDataMemo = {
      signature,
      data: rules.length ? addHomebrewToGameData(DEFAULT_GAME_DATA, rules) : DEFAULT_GAME_DATA,
    };
  }
  return gameDataMemo.data;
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
  const data = getGameData();
  let refsByDb = refsByData.get(data);
  if (!refsByDb) {
    refsByDb = new WeakMap();
    refsByData.set(data, refsByDb);
  }
  let refs = refsByDb.get(db);
  if (!refs) {
    refs = createRefIndex({ data, templates: getItemTemplates(db) });
    refsByDb.set(db, refs);
  }
  return refs;
}
