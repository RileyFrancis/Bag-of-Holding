// ─── character.ts ───
// The character model: meta normalization, the classLevels multiclass model,
// ability scores, sheet defaults and the roster crest. Ported from the root
// characters.js and character-sheet.js.
//
// `classLevels` is authoritative. `classes` (names), `level` (the sum, capped at
// 20) and `subclass` (the first) are mirrors, as `strength` is of `abilities.str`;
// only normalizeCharacterMeta() writes them.
import { ABILITIES, ABILITY_SCORE_MAX, MAX_LEVEL, type AbilityId } from './constants.ts';
import { asRecord, isObjectLike, type UnknownRecord } from './untyped.ts';

export const DEFAULT_CHARACTER_NAME = 'Unnamed Hero';

export type Abilities = Record<AbilityId, number>;

export type ClassEntry = { name: string; level: number; subclass: string };

// A roster crest: one emoji ('' for the name's initial) on a #rrggbb colour ('' for the accent).
export type CharacterIcon = { emoji: string; color: string };

export type ProficiencyLevel = 0 | 1 | 2;

// Everything the sheet adds to a character, as getDefaultSheetFields() fills it.
export type SheetFields = {
  background: string;
  alignment: string;
  subclass: string;
  xp: number;
  size: string;
  spellsEnabled: boolean;
  ac: number;
  speed: number;
  hp: { current: number; max: number; temp: number };
  hitDice: { die: string; max: number; spent: number };
  deathSaves: { successes: number; failures: number };
  inspiration: boolean;
  saveProf: Partial<Record<AbilityId, boolean>>;
  skillProf: Record<string, ProficiencyLevel>;
  armorTraining: { light: boolean; medium: boolean; heavy: boolean; shields: boolean };
  weaponProf: string;
  toolProf: string;
  languages: string;
  backstory: string;
  appearance: string;
  knownSpells: string[];
  // Slots spent per spell level (index 0 = 1st), never slots left.
  spellSlotsUsed: { slots: number[]; pact: number[] };
  statuses: string[];
  featureChoices: UnknownRecord;
  feats: { key: string; id: string }[];
  grantLedger: Record<string, boolean>;
};

export type CharacterMeta = {
  id: string;
  name: string;
  race: string;
  abilities: Abilities;
} & SheetFields & {
    classLevels: ClassEntry[];
    classes: string[];
    level: number;
    strength: number;
    icon: CharacterIcon;
  };

// ─── IDS AND BLANKS ───

// A fresh character id ('c_<time>_<random>').
export function createCharacterId(): string {
  return 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

// A fresh character's meta. The id rides on the character so a slot and its meta can't be orphaned.
export function createBlankCharacterMeta(name = DEFAULT_CHARACTER_NAME): CharacterMeta {
  return normalizeCharacterMeta({
    id: createCharacterId(),
    name,
    strength: 10,
    level: 1,
    race: '',
    classLevels: [],
  });
}

// An empty class row: level 1, no subclass.
export function createBlankClassEntry(name = ''): ClassEntry {
  return { name: String(name).trim(), level: 1, subclass: '' };
}

// Everything the sheet adds to a character, with defaults, as fresh objects.
export function getDefaultSheetFields(): SheetFields {
  return {
    background: '',
    alignment: '',
    subclass: '',
    xp: 0,
    size: 'Medium',
    spellsEnabled: true,
    ac: 10,
    speed: 30,
    hp: { current: 0, max: 0, temp: 0 },
    hitDice: { die: 'd8', max: 1, spent: 0 },
    deathSaves: { successes: 0, failures: 0 },
    inspiration: false,
    saveProf: {},
    skillProf: {},
    armorTraining: { light: false, medium: false, heavy: false, shields: false },
    weaponProf: '',
    toolProf: '',
    languages: '',
    backstory: '',
    appearance: '',
    knownSpells: [],
    spellSlotsUsed: { slots: [], pact: [] },
    statuses: [],
    featureChoices: {},
    feats: [],
    grantLedger: {},
  };
}

// ─── CLASS LEVELS ───

// Clamps a character or class level to 1..MAX_LEVEL.
export function clampLevel(level: number): number {
  return Math.max(1, Math.min(MAX_LEVEL, level));
}

// The key class names compare by, so "fighter" and "Fighter " are one class.
export function getClassNameKey(name: unknown): string {
  return String(name ?? '')
    .trim()
    .toLowerCase();
}

// A class taken twice is one class at the summed level, so the total is kept.
function mergeDuplicateClassEntries(entries: ClassEntry[]): ClassEntry[] {
  const byKey = new Map<string, ClassEntry>();
  entries.forEach(entry => {
    const first = byKey.get(getClassNameKey(entry.name));
    if (!first) {
      byKey.set(getClassNameKey(entry.name), entry);
      return;
    }
    first.level = clampLevel(first.level + entry.level);
    if (!first.subclass) first.subclass = entry.subclass;
  });
  return [...byKey.values()];
}

// Cleans a classLevels list: strings become entries, levels are clamped, nameless
// entries are dropped, and a repeated class folds into its first row.
export function sanitizeClassLevels(raw: unknown[]): ClassEntry[] {
  const entries = raw
    .map(item => (typeof item === 'string' ? { name: item } : asRecord(item ?? {})))
    .map(item => {
      const fields = asRecord(item);
      return {
        name: String(fields.name ?? '').trim(),
        level: clampLevel(parseInt(String(fields.level), 10) || 1),
        subclass: String(fields.subclass ?? '').trim(),
      };
    })
    .filter(entry => entry.name);
  return mergeDuplicateClassEntries(entries);
}

// Reads `classLevels` when present, else folds an older save's classes/level/subclass
// into it. Only a multiclass split is a guess: the first class gets what's left after
// one level each for the rest, so the total comes through exactly.
function normalizeClassLevels(meta: UnknownRecord): ClassEntry[] {
  if (Array.isArray(meta.classLevels)) return sanitizeClassLevels(meta.classLevels);

  const names = Array.isArray(meta.classes)
    ? meta.classes.map(name => String(name).trim()).filter(Boolean)
    : String(meta.classes ?? '')
        .split(/[,/]/)
        .map(name => name.trim())
        .filter(Boolean);
  if (!names.length) return [];

  const total = clampLevel(parseInt(String(meta.level), 10) || 1);
  const first = Math.max(1, total - (names.length - 1));
  return sanitizeClassLevels(
    names.map((name, i) => ({
      name,
      level: i === 0 ? first : 1,
      subclass: i === 0 ? (meta.subclass ?? '') : '',
    })),
  );
}

// The one way to read a character's classes; folds older shapes on the way out.
export function getClassEntries(character: unknown): ClassEntry[] {
  const fields = asRecord(character);
  if (Array.isArray(fields.classLevels) && fields.classLevels.length) return fields.classLevels as ClassEntry[];
  return normalizeClassLevels(fields);
}

// The sum of every class's level, capped at 20; a classless character keeps its typed level.
export function getTotalLevel(entries: ClassEntry[], fallbackLevel: unknown): number {
  if (!entries.length) return clampLevel(parseInt(String(fallbackLevel), 10) || 1);
  return clampLevel(entries.reduce((sum, entry) => sum + entry.level, 0));
}

// ─── ABILITIES ───

// 0 to 30. Zero is a real score (drained to 0 Strength), so it isn't floored to 1.
function clampAbilityScore(score: number): number {
  return Math.max(0, Math.min(ABILITY_SCORE_MAX, score));
}

// Six scores, always. `strengthFallback` is the old top-level `strength`, so a save
// without `abilities` keeps the Strength its inventory was sized for.
export function normalizeAbilities(raw: unknown, strengthFallback: unknown): Abilities {
  const fields = asRecord(raw);
  const abilities = {} as Abilities;
  ABILITIES.forEach(ability => {
    const score = parseInt(String(fields[ability.id]), 10);
    if (Number.isFinite(score)) abilities[ability.id] = clampAbilityScore(score);
    else if (ability.id === 'str')
      abilities[ability.id] = clampAbilityScore(parseInt(String(strengthFallback), 10) || 10);
    else abilities[ability.id] = 10;
  });
  return abilities;
}

// ─── CREST ───

// The first user-perceived character, so a flag or skin-toned emoji stays whole.
export function getFirstGrapheme(text: string): string {
  if (!text) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const first = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)[Symbol.iterator]().next();
    return first.done ? '' : first.value.segment;
  }
  return Array.from(text)[0] ?? '';
}

// Cleans a saved icon: one grapheme of emoji, and a #rrggbb colour or nothing.
export function normalizeCharacterIcon(raw: unknown): CharacterIcon {
  const fields = asRecord(raw);
  const color = String(fields.color ?? '');
  return {
    emoji: getFirstGrapheme(String(fields.emoji ?? '').trim()),
    color: /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : '',
  };
}

// ─── NORMALIZATION ───

// Brings any character meta to the current shape. Old saves and older party data
// carry only name and strength, so every sheet field is filled from the defaults.
export function normalizeCharacterMeta(meta: unknown, id?: string | null): CharacterMeta {
  const fields = asRecord(meta ?? {});
  const abilities = normalizeAbilities(fields.abilities, fields.strength);
  const sheet = getDefaultSheetFields() as unknown as UnknownRecord;

  Object.keys(sheet).forEach(key => {
    if (fields[key] === undefined || fields[key] === null) return;
    // Nested groups merge field by field, so a save missing a newer key keeps its default.
    sheet[key] =
      isObjectLike(sheet[key]) && !Array.isArray(sheet[key])
        ? { ...(sheet[key] as object), ...(fields[key] as object) }
        : fields[key];
  });

  const classLevels = normalizeClassLevels(fields);

  // Key order is part of the shape: placeholder detection compares JSON text.
  return {
    id: id ?? (fields.id as string | undefined) ?? createCharacterId(),
    name: String(fields.name ?? DEFAULT_CHARACTER_NAME),
    race: String(fields.race ?? ''),
    abilities,
    ...(sheet as unknown as SheetFields),
    // The authoritative model and its mirrors, last so nothing merged above overwrites one.
    classLevels,
    classes: classLevels.map(entry => entry.name),
    level: getTotalLevel(classLevels, fields.level),
    subclass: classLevels.find(entry => entry.subclass)?.subclass ?? '',
    strength: abilities.str,
    icon: normalizeCharacterIcon(fields.icon),
  };
}
