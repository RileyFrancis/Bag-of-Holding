// ─── game-data.ts ───
// The rules registries over data/: classes, species, feats, spells, spell slot
// tables and statuses, each cleaned into the shape the rest of core reads, plus
// the merge of usable homebrew into them. Ported from the root class-features.js,
// species-traits.js, feats.js, spells.js, statuses.js and homebrew-share.js.
//
// Classes, subclasses and species are matched by name (free text, trimmed,
// case-insensitive) or by id, so a stored id survives a display-name edit.
import {
  ABILITIES,
  CLASS_SPELLCASTING_TYPES,
  HIT_DIE_SIZES,
  SIZES,
  SUBCLASS_SPELLCASTING_TYPES,
  type AbilityId,
  type ClassSpellcasting,
  type SubclassSpellcasting,
} from './constants.ts';
import { MD_LIST_RE } from './markdown.ts';
import { asRecord, type UnknownRecord } from './untyped.ts';

export type FeatureDef = {
  id: string;
  name: string;
  level: number;
  description: string;
  unlocks: string[];
  options: string[];
};

export type SubclassDef = {
  id: string;
  name: string;
  source: string;
  spellcasting: SubclassSpellcasting;
  features: FeatureDef[];
  homebrew?: boolean;
};

export type ClassDef = {
  id: string;
  name: string;
  source: string;
  hitDie: string;
  savingThrows: AbilityId[];
  spellcasting: ClassSpellcasting;
  subclasses: SubclassDef[];
  features: FeatureDef[];
  homebrew?: boolean;
};

export type SpeciesDef = {
  id: string;
  name: string;
  size: string;
  speed: number | null;
  traits: FeatureDef[];
  homebrew?: boolean;
};

export type FeatCategory = 'origin' | 'general' | 'fighting-style' | 'epic-boon';

export type FeatRequirements = {
  level: number;
  abilities: AbilityId[];
  abilityMin: number;
  armor: string;
  spellcasting: boolean;
  fightingStyle: boolean;
};

export type AbilityIncrease = { abilities: AbilityId[]; max: number };

export type FeatDef = {
  id: string;
  name: string;
  category: FeatCategory;
  prerequisite: string;
  requires: FeatRequirements;
  isRepeatable: boolean;
  abilityIncrease: AbilityIncrease | null;
  description: string;
  homebrew?: boolean;
};

export type SpellDef = {
  id: string;
  name: string;
  level: number;
  school: string;
  castingTime: string;
  range: string;
  components: string;
  duration: string;
  classes: string[];
  source: string;
  description: string;
  homebrew?: boolean;
};

// Slots per spell level (nine numbers) keyed by class or caster level.
export type SlotsByLevel = Record<number, number[]>;

export type SpellSlotClass = {
  name: string;
  slotsByLevel: SlotsByLevel;
  cantripsByLevel: number[] | null;
  preparedByLevel: number[] | null;
};

export type StatusDef = { id: string; name: string; derived: string | null; maxLevel: number; description: string };

// A usable homebrew background: only its name and description are read.
export type BackgroundDef = { id: string; name: string; description: string };

// Every registry the rules read. Build one with buildGameData() and treat it as
// read-only; a change of usable homebrew builds a new one.
export type GameData = {
  classes: ClassDef[];
  species: SpeciesDef[];
  feats: FeatDef[];
  spells: SpellDef[];
  spellSlotClasses: SpellSlotClass[];
  multiclassSlots: SlotsByLevel;
  statuses: StatusDef[];
  backgrounds: BackgroundDef[];
};

// The raw data files, as JSON.parse() gives them.
export type GameDataFiles = {
  classes: unknown;
  species: unknown;
  feats: unknown;
  spells: unknown;
  spellSlots: unknown;
  statuses: unknown;
};

export const FEAT_CATEGORIES: readonly { id: FeatCategory; label: string }[] = [
  { id: 'origin', label: 'Origin' },
  { id: 'general', label: 'General' },
  { id: 'fighting-style', label: 'Fighting Style' },
  { id: 'epic-boon', label: 'Epic Boon' },
];

export const FEAT_ARMOR_LABELS: Record<string, string> = {
  light: 'Light Armor',
  medium: 'Medium Armor',
  heavy: 'Heavy Armor',
  shields: 'Shield',
};

const ABILITY_IDS: readonly string[] = ABILITIES.map(a => a.id);

// ─── SHARED CLEANERS ───

// Short book label ("PHB"), free text and trimmed.
export function cleanSource(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .slice(0, 40);
}

// The explicit picks a feature or trait offers, trimmed and de-duplicated.
export function normalizeFeatureOptions(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map(o => String(o ?? '').trim()).filter(Boolean))];
}

// One unlock key or several, always read back as an array.
export function normalizeUnlocks(raw: unknown): string[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map(k => String(k).trim()).filter(Boolean);
}

// A description is Markdown, or an array of blocks (JSON has no multi-line
// string). Blocks join with a blank line, except two consecutive list items,
// which run on: a blank between bullets would split the list. A nested array is
// one block whose lines stay together (a `<table>`, a stanza).
export function normalizeDescription(raw: unknown): string {
  if (!Array.isArray(raw)) return String(raw ?? '');

  const blocks = raw.map(b => (Array.isArray(b) ? b.map(line => String(line ?? '')).join('\n') : String(b ?? '')));

  return blocks.reduce((acc: string, block: string, i: number) => {
    if (i === 0) return block;
    const prevLine = acc.slice(acc.lastIndexOf('\n') + 1);
    const thisLine = block.slice(0, block.indexOf('\n') + 1 || undefined);
    const isRunOn = MD_LIST_RE.test(prevLine) && MD_LIST_RE.test(thisLine);
    return acc + (isRunOn ? '\n' : '\n\n') + block;
  }, '');
}

// ─── CLASSES ───

// One class or subclass feature in its stored shape, or null when unusable.
export function sanitizeFeature(raw: unknown): FeatureDef | null {
  const f = asRecord(raw);
  const id = String(f.id ?? '').trim();
  const name = String(f.name ?? '').trim();
  const level = parseInt(f.level as string, 10);
  if (!id || !name || !Number.isFinite(level)) return null;
  return {
    id,
    name,
    level: Math.max(1, Math.min(20, level)),
    description: normalizeDescription(f.description),
    unlocks: normalizeUnlocks(f.unlocks),
    options: normalizeFeatureOptions(f.options),
  };
}

function sanitizeFeatures(raw: unknown, sanitize: (f: unknown) => FeatureDef | null): FeatureDef[] {
  return (Array.isArray(raw) ? raw : []).map(sanitize).filter((f): f is FeatureDef => !!f);
}

// The class-wide facts Character Setup and the Spells view read: hit die (or ''),
// the two save proficiencies, and the caster type.
export function normalizeClassBasics(raw: unknown): Pick<ClassDef, 'hitDie' | 'savingThrows' | 'spellcasting'> {
  const c = asRecord(raw);
  const saves = (Array.isArray(c.savingThrows) ? c.savingThrows : []).filter(a => ABILITY_IDS.includes(a));
  return {
    hitDie: HIT_DIE_SIZES.includes(c.hitDie as string) ? (c.hitDie as string) : '',
    savingThrows: [...new Set(saves)] as AbilityId[],
    spellcasting: CLASS_SPELLCASTING_TYPES.includes(c.spellcasting as ClassSpellcasting)
      ? (c.spellcasting as ClassSpellcasting)
      : 'none',
  };
}

// A subclass's caster type: 'third' or 'none'.
export function normalizeSubclassSpellcasting(raw: unknown): SubclassSpellcasting {
  return SUBCLASS_SPELLCASTING_TYPES.includes(raw as SubclassSpellcasting) ? (raw as SubclassSpellcasting) : 'none';
}

// A subclass is a class in miniature, with features gated by level.
function sanitizeSubclassList(raw: unknown): SubclassDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const s = asRecord(entry);
      const id = String(s.id ?? '').trim();
      const name = String(s.name ?? '').trim();
      if (!id || !name) return null;
      const features = sanitizeFeatures(s.features, sanitizeFeature);
      return features.length
        ? {
            id,
            name,
            source: cleanSource(s.source),
            spellcasting: normalizeSubclassSpellcasting(s.spellcasting),
            features,
          }
        : null;
    })
    .filter((s): s is SubclassDef => !!s);
}

// classes.json's list in the registry's shape; a class with no usable features is dropped.
export function sanitizeClassList(raw: unknown): ClassDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const c = asRecord(entry);
      const id = String(c.id ?? '').trim();
      const name = String(c.name ?? '').trim();
      if (!id || !name) return null;
      const features = sanitizeFeatures(c.features, sanitizeFeature);
      return features.length
        ? {
            id,
            name,
            source: cleanSource(c.source),
            ...normalizeClassBasics(c),
            subclasses: sanitizeSubclassList(c.subclasses),
            features,
          }
        : null;
    })
    .filter((c): c is ClassDef => !!c);
}

// ─── SPECIES ───

// A species' size (one of SIZES, "Small or Medium", or '') and walking speed in feet (or null).
export function normalizeSpeciesBasics(raw: unknown): Pick<SpeciesDef, 'size' | 'speed'> {
  const s = asRecord(raw);
  const size = String(s.size ?? '').trim();
  const speed = parseInt(s.speed as string, 10);
  return {
    size: SIZES.includes(size) || size === 'Small or Medium' ? size : '',
    speed: Number.isFinite(speed) && speed >= 0 ? speed : null,
  };
}

// One species trait in its stored shape, or null. `level` is optional here (defaults to 1).
export function sanitizeTrait(raw: unknown): FeatureDef | null {
  const t = asRecord(raw);
  const id = String(t.id ?? '').trim();
  const name = String(t.name ?? '').trim();
  if (!id || !name) return null;
  const level = parseInt(t.level as string, 10);
  return {
    id,
    name,
    level: Number.isFinite(level) ? Math.max(1, Math.min(20, level)) : 1,
    description: normalizeDescription(t.description),
    unlocks: normalizeUnlocks(t.unlocks),
    options: normalizeFeatureOptions(t.options),
  };
}

// species.json's list; a species with no usable traits is dropped.
export function sanitizeSpeciesList(raw: unknown): SpeciesDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const s = asRecord(entry);
      const id = String(s.id ?? '').trim();
      const name = String(s.name ?? '').trim();
      if (!id || !name) return null;
      const traits = sanitizeFeatures(s.traits, sanitizeTrait);
      return traits.length ? { id, name, ...normalizeSpeciesBasics(s), traits } : null;
    })
    .filter((s): s is SpeciesDef => !!s);
}

// ─── FEATS ───

function sanitizeFeatRequires(raw: unknown): FeatRequirements {
  const r = asRecord(raw);
  const level = parseInt(r.level as string, 10);
  const abilityMin = parseInt(r.abilityMin as string, 10);
  const abilities = (Array.isArray(r.abilities) ? r.abilities : []).filter(a => ABILITY_IDS.includes(a));
  return {
    level: Number.isFinite(level) ? level : 0,
    abilities,
    abilityMin: abilities.length && Number.isFinite(abilityMin) ? abilityMin : 0,
    armor: Object.hasOwn(FEAT_ARMOR_LABELS, r.armor as string) ? (r.armor as string) : '',
    spellcasting: r.spellcasting === true,
    fightingStyle: r.fightingStyle === true,
  };
}

// The +1 a feat grants, or null. An empty ability list means any of the six.
function sanitizeAbilityIncrease(raw: unknown): AbilityIncrease | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as UnknownRecord;
  const listed = (Array.isArray(r.abilities) ? r.abilities : []).filter(a => ABILITY_IDS.includes(a));
  const max = parseInt(r.max as string, 10);
  return {
    abilities: (listed.length ? [...new Set(listed)] : ABILITY_IDS) as AbilityId[],
    max: Number.isFinite(max) ? max : 20,
  };
}

// A raw feat list in the registry's shape, dropping entries with no id or name.
export function sanitizeFeatList(raw: unknown): FeatDef[] {
  if (!Array.isArray(raw)) return [];
  const categoryIds: readonly string[] = FEAT_CATEGORIES.map(c => c.id);
  return raw
    .map(entry => {
      const f = asRecord(entry);
      const id = String(f.id ?? '').trim();
      const name = String(f.name ?? '').trim();
      if (!id || !name) return null;
      return {
        id,
        name,
        category: (categoryIds.includes(f.category as string) ? f.category : 'general') as FeatCategory,
        prerequisite: String(f.prerequisite ?? '').trim(),
        requires: sanitizeFeatRequires(f.requires),
        isRepeatable: f.repeatable === true,
        abilityIncrease: sanitizeAbilityIncrease(f.abilityIncrease),
        description: normalizeDescription(f.description),
      };
    })
    .filter((f): f is FeatDef => !!f);
}

// ─── SPELLS AND SLOT TABLES ───

// A raw spell list in the app's shape, dropping entries with no id, name, level or class.
export function sanitizeSpellList(raw: unknown): SpellDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const s = asRecord(entry);
      const id = String(s.id ?? '').trim();
      const name = String(s.name ?? '').trim();
      const level = parseInt(s.level as string, 10);
      if (!id || !name || !Number.isFinite(level)) return null;
      const classes = (Array.isArray(s.classes) ? s.classes : []).map(c => String(c).trim()).filter(Boolean);
      if (!classes.length) return null;
      return {
        id,
        name,
        level: Math.max(0, Math.min(9, level)),
        school: String(s.school ?? '').trim(),
        castingTime: String(s.castingTime ?? '').trim(),
        range: String(s.range ?? '').trim(),
        components: String(s.components ?? '').trim(),
        duration: String(s.duration ?? '').trim(),
        classes,
        source: cleanSource(s.source),
        description: String(s.description ?? ''),
      };
    })
    .filter((s): s is SpellDef => !!s);
}

// A class's `slotsByLevel` or the `multiclassSlotsByLevel` table: level → nine numbers.
export function sanitizeSlotsByLevel(raw: unknown): SlotsByLevel {
  const slotsByLevel: SlotsByLevel = {};
  Object.entries(asRecord(raw)).forEach(([level, slots]) => {
    const lvl = parseInt(level, 10);
    if (!Number.isFinite(lvl) || lvl < 1 || lvl > 20) return;
    if (!Array.isArray(slots)) return;
    slotsByLevel[lvl] = Array.from({ length: 9 }, (_, i) => Math.max(0, parseInt(slots[i], 10) || 0));
  });
  return slotsByLevel;
}

// Twenty counts indexed by class level − 1, or null when the table lacks the column.
function sanitizeCountsByLevel(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  return Array.from({ length: 20 }, (_, i) => Math.max(0, parseInt(raw[i], 10) || 0));
}

// spell-slots.json's class tables; a class with no slot rows is dropped.
export function sanitizeSpellSlotClasses(raw: unknown): SpellSlotClass[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const c = asRecord(entry);
      const name = String(c.name ?? '').trim();
      if (!name) return null;
      const slotsByLevel = sanitizeSlotsByLevel(c.slotsByLevel);
      return Object.keys(slotsByLevel).length
        ? {
            name,
            slotsByLevel,
            cantripsByLevel: sanitizeCountsByLevel(c.cantripsByLevel),
            preparedByLevel: sanitizeCountsByLevel(c.preparedByLevel),
          }
        : null;
    })
    .filter((c): c is SpellSlotClass => !!c);
}

// ─── STATUSES ───

// statuses.json's list in the registry's shape.
export function sanitizeStatusList(raw: unknown): StatusDef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(entry => {
      const s = asRecord(entry);
      const id = String(s.id ?? '').trim();
      const name = String(s.name ?? '').trim();
      if (!id || !name) return null;
      return {
        id,
        name,
        derived: s.derived ? String(s.derived) : null,
        maxLevel: Math.max(1, Math.min(99, parseInt(s.maxLevel as string, 10) || 1)),
        description: normalizeDescription(s.description),
      };
    })
    .filter((s): s is StatusDef => !!s);
}

// The statuses a player may pick; derived ones (Encumbered) are never stored.
export function getPickableStatuses(data: GameData): StatusDef[] {
  return data.statuses.filter(s => !s.derived);
}

// ─── BUILDING THE REGISTRIES ───

// The registries from the data files, with no homebrew.
export function buildDefaultGameData(files: GameDataFiles): GameData {
  const spellSlots = asRecord(files.spellSlots);
  return {
    classes: sanitizeClassList(asRecord(files.classes).classes),
    species: sanitizeSpeciesList(asRecord(files.species).species),
    feats: sanitizeFeatList(asRecord(files.feats).feats),
    spells: sanitizeSpellList(asRecord(files.spells).spells),
    spellSlotClasses: sanitizeSpellSlotClasses(spellSlots.classes),
    multiclassSlots: sanitizeSlotsByLevel(spellSlots.multiclassSlotsByLevel),
    statuses: sanitizeStatusList(asRecord(files.statuses).statuses),
    backgrounds: [],
  };
}

// The defaults plus usable homebrew entries (each { kind, id, name, … } as saved).
// A built-in class gains homebrew subclasses too, matched by name. Copies, never
// the defaults' own class objects.
export function addHomebrewToGameData(defaults: GameData, usableHomebrew: readonly unknown[]): GameData {
  const ofKind = (kind: string) => usableHomebrew.map(asRecord).filter(e => e.kind === kind);

  const classes = defaults.classes.map(c => ({ ...c, subclasses: c.subclasses.slice() }));
  ofKind('class').forEach(e => {
    classes.push({
      id: e.id as string,
      name: e.name as string,
      source: cleanSource(e.source || 'HB'),
      homebrew: true,
      ...normalizeClassBasics(e),
      subclasses: [],
      features: sanitizeFeatures(e.features ?? [], sanitizeFeature),
    });
  });
  ofKind('subclass').forEach(e => {
    const key = String(e.className ?? '')
      .trim()
      .toLowerCase();
    const parent = classes.find(c => c.name.toLowerCase() === key);
    if (!parent) return;
    parent.subclasses.push({
      id: e.id as string,
      name: e.name as string,
      source: cleanSource(e.source || 'HB'),
      homebrew: true,
      spellcasting: normalizeSubclassSpellcasting(e.spellcasting),
      features: sanitizeFeatures(e.features ?? [], sanitizeFeature),
    });
  });

  // A spell on no class's list would be dropped, so it goes under the opt-in "Homebrew" class.
  const homebrewSpells = ofKind('spell').map(e => ({
    ...e,
    classes: ((e.classes ?? []) as { length?: number }).length ? e.classes : ['Homebrew'],
  }));

  return {
    ...defaults,
    classes,
    species: defaults.species.concat(
      ofKind('species').map(e => ({
        id: e.id as string,
        name: e.name as string,
        homebrew: true,
        ...normalizeSpeciesBasics(e),
        traits: sanitizeFeatures(e.traits ?? [], sanitizeTrait),
      })),
    ),
    feats: defaults.feats.concat(sanitizeFeatList(ofKind('feat')).map(f => ({ ...f, homebrew: true }))),
    spells: defaults.spells.concat(sanitizeSpellList(homebrewSpells).map(s => ({ ...s, homebrew: true }))),
    backgrounds: ofKind('background').map(e => ({
      id: e.id as string,
      name: e.name as string,
      description: normalizeDescription(e.description),
    })),
  };
}

// ─── LOOKUPS ───

function getNameKey(name: unknown): string {
  return String(name ?? '')
    .trim()
    .toLowerCase();
}

// A class by typed name or id, or null.
export function findClassByName(data: GameData, name: unknown): ClassDef | null {
  const key = getNameKey(name);
  if (!key) return null;
  return data.classes.find(c => c.name.toLowerCase() === key || c.id === key) ?? null;
}

// A character's free-text subclass, matched against one class's subclasses.
export function findSubclassByName(classDef: ClassDef | null, name: unknown): SubclassDef | null {
  const key = getNameKey(name);
  if (!key || !classDef) return null;
  return (classDef.subclasses ?? []).find(s => s.name.toLowerCase() === key || s.id === key) ?? null;
}

// A species by typed name or id, or null.
export function findSpeciesByName(data: GameData, name: unknown): SpeciesDef | null {
  const key = getNameKey(name);
  if (!key) return null;
  return data.species.find(s => s.name.toLowerCase() === key || s.id === key) ?? null;
}

// A feat by id, or null.
export function findFeatById(data: GameData, id: unknown): FeatDef | null {
  return data.feats.find(f => f.id === id) ?? null;
}

// "Origin", "Fighting Style"; the id itself for one the app does not know.
export function getFeatCategoryLabel(id: string): string {
  return FEAT_CATEGORIES.find(c => c.id === id)?.label ?? id;
}

// A class or subclass feature, or a species trait, by id; null when none has it.
export function findFeatureById(data: GameData, id: unknown): FeatureDef | null {
  for (const c of data.classes) {
    const own = c.features.find(f => f.id === id);
    if (own) return own;
    for (const sc of c.subclasses ?? []) {
      const sub = sc.features.find(f => f.id === id);
      if (sub) return sub;
    }
  }
  for (const s of data.species) {
    const trait = s.traits.find(t => t.id === id);
    if (trait) return trait;
  }
  return null;
}

// A spell by id, or null.
export function findSpellById(data: GameData, id: unknown): SpellDef | null {
  return data.spells.find(s => s.id === id) ?? null;
}
