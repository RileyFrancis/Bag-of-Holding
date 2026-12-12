// ─── refs.ts ───
// What a tag ref (`@spell:mending`) points at: every ref kind's entries, read
// from the registries, and the `@` menu's search. Ported from the ref lookups in
// the root tags.js. Refs are ids, never names; a name is looked up to show.
import { ABILITIES, SKILLS } from './constants.ts';
import { getFeatCategoryLabel, getPickableStatuses, type GameData } from './game-data.ts';
import type { ItemTemplate } from './item-types.ts';
import { TAG_REF_KINDS, isRefKind, rankEntriesByName, type RefEntry, type RankedEntry } from './tags.ts';

const TAG_ARMOR_REFS: RefEntry[] = [
  { id: 'light', name: 'Light Armor' },
  { id: 'medium', name: 'Medium Armor' },
  { id: 'heavy', name: 'Heavy Armor' },
  { id: 'shields', name: 'Shields' },
];
const TAG_WEAPON_REFS: RefEntry[] = [
  { id: 'simple', name: 'Simple Weapons' },
  { id: 'martial', name: 'Martial Weapons' },
];
const TAG_TOOL_NAMES = [
  "Alchemist's Supplies",
  "Brewer's Supplies",
  "Calligrapher's Supplies",
  "Carpenter's Tools",
  "Cartographer's Tools",
  "Cobbler's Tools",
  "Cook's Utensils",
  "Glassblower's Tools",
  "Jeweler's Tools",
  "Leatherworker's Tools",
  "Mason's Tools",
  "Painter's Supplies",
  "Potter's Tools",
  "Smith's Tools",
  "Tinker's Tools",
  "Weaver's Tools",
  "Woodcarver's Tools",
  'Disguise Kit',
  'Forgery Kit',
  'Gaming Set',
  'Herbalism Kit',
  'Musical Instrument',
  "Navigator's Tools",
  "Poisoner's Kit",
  "Thieves' Tools",
];
const TAG_LANGUAGE_NAMES = [
  'Common',
  'Common Sign Language',
  'Draconic',
  'Dwarvish',
  'Elvish',
  'Giant',
  'Gnomish',
  'Goblin',
  'Halfling',
  'Orc',
  'Abyssal',
  'Celestial',
  'Deep Speech',
  'Druidic',
  'Infernal',
  'Primordial',
  'Sylvan',
  "Thieves' Cant",
  'Undercommon',
];
const TAG_DAMAGE_TYPE_NAMES = [
  'Acid',
  'Bludgeoning',
  'Cold',
  'Fire',
  'Force',
  'Lightning',
  'Necrotic',
  'Piercing',
  'Poison',
  'Psychic',
  'Radiant',
  'Slashing',
  'Thunder',
];

// What the ref entries are read from: the registries (homebrew merged in), and
// the item templates (default and custom, homebrew items flagged `_homebrew`).
export type RefContext = { data: GameData; templates: Record<string, ItemTemplate> };

export type KindedRefEntry = RefEntry & { kind: string; searchName: string };
export type RefSearchGroup = { kind: string; label: string; entries: RankedEntry<KindedRefEntry>[] };

// Fixed lists keyed by a slug of the name ("Thieves' Tools" → thieves-tools).
function getNamedRefEntries(names: string[]): RefEntry[] {
  return names.map(name => ({
    id: name
      .toLowerCase()
      .replace(/'/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    name,
  }));
}

function getSpellRefEntries({ data }: RefContext): RefEntry[] {
  const homebrewIds = new Set(data.spells.filter(s => s.homebrew).map(s => s.id));
  return data.spells.map(s => ({
    id: s.id,
    name: s.name,
    detail: s.level === 0 ? 'Cantrip' : `Level ${s.level}`,
    isHomebrew: homebrewIds.has(s.id),
  }));
}

// Placeable templates only: an `abstract` family header is never a thing to grant.
function getItemRefEntries({ templates }: RefContext): RefEntry[] {
  return Object.values(templates)
    .filter(t => t && t.id && t.name && !t.abstract)
    .map(t => ({ id: t.id, name: t.name, isHomebrew: !!(t as { _homebrew?: unknown })._homebrew }));
}

function getSubclassRefEntries({ data }: RefContext): RefEntry[] {
  const out: RefEntry[] = [];
  data.classes.forEach(c =>
    (c.subclasses ?? []).forEach(sc =>
      out.push({ id: sc.id, name: sc.name, detail: c.name, isHomebrew: !!(c.homebrew || sc.homebrew) }),
    ),
  );
  return out;
}

// Class and subclass features, then species traits; `detail` says whose.
function getFeatureRefEntries({ data }: RefContext): RefEntry[] {
  const out: RefEntry[] = [];
  data.classes.forEach(c => {
    c.features.forEach(f => out.push({ id: f.id, name: f.name, detail: c.name, isHomebrew: !!c.homebrew }));
    (c.subclasses ?? []).forEach(sc =>
      sc.features.forEach(f =>
        out.push({ id: f.id, name: f.name, detail: sc.name, isHomebrew: !!(c.homebrew || sc.homebrew) }),
      ),
    );
  });
  data.species.forEach(s =>
    s.traits.forEach(t => out.push({ id: t.id, name: t.name, detail: s.name, isHomebrew: !!s.homebrew })),
  );
  return out;
}

// Each ref kind's entries, by kind id.
const REF_ENTRY_SOURCES: Record<string, (context: RefContext) => RefEntry[]> = {
  spell: getSpellRefEntries,
  feat: ({ data }) =>
    data.feats.map(f => ({
      id: f.id,
      name: f.name,
      detail: getFeatCategoryLabel(f.category),
      isHomebrew: !!f.homebrew,
    })),
  item: getItemRefEntries,
  class: ({ data }) => data.classes.map(c => ({ id: c.id, name: c.name, isHomebrew: !!c.homebrew })),
  subclass: getSubclassRefEntries,
  species: ({ data }) => data.species.map(s => ({ id: s.id, name: s.name, isHomebrew: !!s.homebrew })),
  background: ({ data }) => data.backgrounds.map(b => ({ id: b.id, name: b.name, isHomebrew: true })),
  feature: getFeatureRefEntries,
  ability: () => ABILITIES.map(a => ({ id: a.id, name: a.label })),
  skill: () => SKILLS.map(s => ({ id: s.id, name: s.label })),
  save: () => ABILITIES.map(a => ({ id: a.id, name: `${a.label} Saves` })),
  armor: () => TAG_ARMOR_REFS,
  weapon: () => TAG_WEAPON_REFS,
  tool: () => getNamedRefEntries(TAG_TOOL_NAMES),
  language: () => getNamedRefEntries(TAG_LANGUAGE_NAMES),
  condition: ({ data }) => getPickableStatuses(data).map(s => ({ id: s.id, name: s.name })),
  'damage-type': () => getNamedRefEntries(TAG_DAMAGE_TYPE_NAMES),
};

export type RefIndex = {
  getRefEntries(kind: string): KindedRefEntry[];
  resolveRef(kind: string, id: string): KindedRefEntry | null;
  getRefDisplayName(kind: string, id: string): string;
  searchRefs(query: unknown, options?: { kinds?: string[] | null; perGroup?: number }): RefSearchGroup[];
};

// Lookups over one context. Each kind's entries are built on first use; build a
// new index when the registries or templates change.
export function createRefIndex(context: RefContext): RefIndex {
  const byKind = new Map<string, { list: KindedRefEntry[]; byId: Map<string, KindedRefEntry> }>();
  const getIndex = (kind: string) => {
    let index = byKind.get(kind);
    if (!index) {
      const source = Object.hasOwn(REF_ENTRY_SOURCES, kind) ? REF_ENTRY_SOURCES[kind] : null;
      const list = (source ? source(context) : []).map(e => ({ ...e, kind, searchName: e.name.toLowerCase() }));
      index = { list, byId: new Map(list.map(e => [e.id, e])) };
      byKind.set(kind, index);
    }
    return index;
  };

  const resolveRef = (kind: string, id: string) => (isRefKind(kind) ? (getIndex(kind).byId.get(id) ?? null) : null);

  return {
    getRefEntries: kind => getIndex(kind).list,
    resolveRef,
    getRefDisplayName: (kind, id) => resolveRef(kind, id)?.name ?? id,

    // The `@` menu's matches, grouped by kind. "spell:mend" narrows to one kind.
    // Groups are ordered by their best match, so the first entry of the first
    // group is the one Enter takes.
    searchRefs(query, { kinds = null, perGroup = 5 } = {}) {
      let q = String(query ?? '')
        .trim()
        .toLowerCase();
      let allowed = kinds ?? TAG_REF_KINDS.map(k => k.id);
      const narrowed = /^([a-z-]+):(.*)$/.exec(q);
      if (narrowed && isRefKind(narrowed[1])) {
        allowed = allowed.filter(k => k === narrowed[1]);
        q = narrowed[2];
      }

      const groups: (RefSearchGroup & { order: number; best: number })[] = [];
      TAG_REF_KINDS.forEach((def, order) => {
        if (!allowed.includes(def.id)) return;
        const ranked = rankEntriesByName(getIndex(def.id).list, q);
        if (ranked.length)
          groups.push({
            kind: def.id,
            label: def.label,
            order,
            best: ranked[0].score,
            entries: ranked.slice(0, perGroup),
          });
      });
      groups.sort((a, b) => a.best - b.best || a.order - b.order);
      return groups.map(({ kind, label, entries }) => ({ kind, label, entries }));
    },
  };
}
