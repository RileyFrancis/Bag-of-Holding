// ─── character-setup.ts ───
// Character Setup: the form that edits what a character *is* (name, crest,
// species, background, alignment, the classes they have levels in), never what
// the sheet owns, except the few fields a class or species settles. Ported from
// the root character-setup.js. The form is a working copy, written to the
// character only on Save, so Cancel means something.
import {
  clampLevel,
  createBlankCharacterMeta,
  getClassEntries,
  getClassNameKey,
  getDefaultSheetFields,
  getTotalLevel,
  normalizeCharacterIcon,
  sanitizeClassLevels,
  type CharacterIcon,
  type CharacterMeta,
  type ClassEntry,
} from './character.ts';
import { SIZES } from './constants.ts';
import { getClassUnlockKeys } from './features.ts';
import { findClassByName, findSpeciesByName, type GameData } from './game-data.ts';
import { isSpellSheetEnabled } from './spell-slots.ts';

export const ALIGNMENTS = [
  'Lawful Good',
  'Neutral Good',
  'Chaotic Good',
  'Lawful Neutral',
  'True Neutral',
  'Chaotic Neutral',
  'Lawful Evil',
  'Neutral Evil',
  'Chaotic Evil',
];

// The crest picker's colours. A colour is saved as hex data on the character, so
// these are presets for a user's choice, not palette colours; '' is the accent.
export const CHAR_ICON_COLORS = [
  '',
  '#9e2a2b',
  '#c2571a',
  '#b8860b',
  '#4f7d2a',
  '#1f7a6d',
  '#2b5d9e',
  '#5b3f9e',
  '#9e3f7a',
  '#6b4f36',
  '#3a3f47',
];

export const CHAR_ICON_EMOJIS = [
  '⚔️',
  '🗡️',
  '🏹',
  '🛡️',
  '🪓',
  '🔨',
  '🪄',
  '🔮',
  '📜',
  '📖',
  '🧪',
  '🎻',
  '🧙',
  '🧝',
  '🧛',
  '🧚',
  '🥷',
  '🤺',
  '👑',
  '💀',
  '👹',
  '👻',
  '🐉',
  '🦄',
  '🐺',
  '🦉',
  '🦅',
  '🐻',
  '🐍',
  '🦇',
  '🕷️',
  '🐈‍⬛',
  '🔥',
  '❄️',
  '⚡',
  '🌙',
  '☀️',
  '⭐',
  '🌿',
  '🍄',
  '🌹',
  '🌊',
  '🗝️',
  '💎',
  '💰',
  '🎲',
  '🍺',
  '⚖️',
];

export const CHARACTER_NAME_MAX = 40; // characters
export const SPECIES_NAME_MAX = 30; // characters
export const BACKGROUND_NAME_MAX = 40; // characters
export const ALIGNMENT_NAME_MAX = 30; // characters
export const CLASS_NAME_MAX = 40; // characters, also a subclass name

// The form's state. `levelText` is the plain Level box, shown only with no classes.
export type SetupForm = {
  name: string;
  race: string;
  background: string;
  alignment: string;
  levelText: string;
  classLevels: ClassEntry[];
  spellsEnabled: boolean;
  icon: CharacterIcon;
};

// The form for a character, or for a new one when `character` is null. The class
// rows are copies, so nothing reaches the model before Save.
export function createSetupForm(character: CharacterMeta | null): SetupForm {
  const c = character ?? createBlankCharacterMeta('');
  return {
    name: character ? c.name : '',
    race: c.race ?? '',
    background: c.background ?? '',
    alignment: c.alignment ?? '',
    levelText: String(c.level ?? 1),
    classLevels: getClassEntries(c).map(e => ({ ...e })),
    spellsEnabled: isSpellSheetEnabled(c),
    icon: normalizeCharacterIcon(c.icon),
  };
}

// A class row's level as typed: a number clamps to 1..20, anything else is 1.
export function parseClassRowLevel(text: string): number {
  const n = parseInt(text, 10);
  return Number.isFinite(n) ? clampLevel(n) : 1;
}

// The fields a Save writes. `abilities` is deliberately absent: every caller
// merges these over the character, which carries the scores through (and a new
// character gets six 10s). `level` matters only to a classless character.
export function getSetupFields(form: SetupForm, current: CharacterMeta | null): Partial<CharacterMeta> {
  const level = parseInt(form.levelText, 10);
  return {
    name: form.name.trim() || 'Unnamed Hero',
    race: form.race.trim(),
    background: form.background.trim(),
    alignment: form.alignment.trim(),
    classLevels: form.classLevels,
    level: Number.isFinite(level) ? level : (current?.level ?? 1),
    spellsEnabled: form.spellsEnabled,
    icon: { ...form.icon },
  };
}

// The sheet fields Setup fills from the registries when the first class or the
// species changes: hit die and saves from the first class (a multiclass grants
// no saves), size and speed from the species. Only on a change, so a hand edit
// made afterwards sticks.
export function getSetupFilledFields(
  data: GameData,
  current: CharacterMeta | null,
  fields: Partial<CharacterMeta>,
): Partial<CharacterMeta> {
  const base = current ?? getDefaultSheetFields();
  const out: Partial<CharacterMeta> = {};

  // First class: swap the old class's saves for the new one's, and take its hit die.
  const oldClass = current ? findClassByName(data, getClassEntries(current)[0]?.name) : null;
  const newClass = findClassByName(data, fields.classLevels?.[0]?.name);
  if (newClass && newClass.id !== oldClass?.id) {
    if (newClass.hitDie) out.hitDice = { ...base.hitDice, die: newClass.hitDie };
    const saveProf = { ...base.saveProf };
    (oldClass?.savingThrows ?? []).forEach(a => {
      delete saveProf[a];
    });
    newClass.savingThrows.forEach(a => {
      saveProf[a] = true;
    });
    out.saveProf = saveProf;
  }

  // Species: size and speed, unless the sheet holds something other than the
  // blank default or the old species' value (a hand edit).
  const oldSpecies = current ? findSpeciesByName(data, current.race) : null;
  const newSpecies = findSpeciesByName(data, fields.race);
  if (newSpecies && newSpecies.id !== oldSpecies?.id) {
    const defaults = getDefaultSheetFields();
    const isUnedited = (key: 'speed' | 'size', oldValue: unknown) =>
      base[key] === defaults[key] || (oldValue != null && base[key] === oldValue);
    if (newSpecies.speed != null && isUnedited('speed', oldSpecies?.speed)) out.speed = newSpecies.speed;
    if (SIZES.includes(newSpecies.size) && isUnedited('size', oldSpecies?.size)) out.size = newSpecies.size;
  }
  return out;
}

// Everything a Save merges over the character: the form's fields plus what the registries fill.
export function getSetupResult(data: GameData, form: SetupForm, current: CharacterMeta | null): Partial<CharacterMeta> {
  const fields = getSetupFields(form, current);
  return { ...fields, ...getSetupFilledFields(data, current, fields) };
}

// ─── CLASS ROWS ───

// Indexes of rows naming a class an earlier row already has.
export function getDuplicateClassIndexes(rows: ClassEntry[]): Set<number> {
  const seen = new Set<string>();
  const duplicates = new Set<number>();
  rows.forEach((entry, i) => {
    const key = getClassNameKey(entry.name);
    if (!key) return;
    if (seen.has(key)) duplicates.add(i);
    else seen.add(key);
  });
  return duplicates;
}

// Why the form can't be saved, or '' when it can.
export function getDuplicateClassMessage(rows: ClassEntry[]): string {
  const duplicates = getDuplicateClassIndexes(rows);
  const firstName = duplicates.size ? rows[[...duplicates][0]].name.trim() : '';
  return firstName ? `${firstName} is already on this character. Raise that row's level instead.` : '';
}

// Whether a class row asks for a subclass yet, and the subclasses its class
// offers. An unknown class shows the field: hiding a box the app can't reason
// about would read as the app having eaten it.
export function getClassRowSubclass(data: GameData, entry: ClassEntry): { isShown: boolean; options: string[] } {
  const def = findClassByName(data, entry.name);
  const keys = getClassUnlockKeys(def, entry.subclass, entry.level);
  return { isShown: !keys || keys.has('subclass'), options: (def?.subclasses ?? []).map(sc => sc.name) };
}

// "Level 7" under the rows, or '' with no classes (the plain Level box shows instead).
export function getSetupTotalLevelText(rows: ClassEntry[]): string {
  return rows.length ? `Level ${getTotalLevel(sanitizeClassLevels(rows), 1)}` : '';
}

// The suggestions a free-text field offers: every name containing what is typed,
// or all of them when the field is empty or holds one of them exactly.
export function getFieldSuggestions(options: readonly string[], typed: string): string[] {
  const unique = [...new Set(options)];
  const query = typed.trim().toLowerCase();
  if (!query || unique.some(name => name.toLowerCase() === query)) return unique;
  return unique.filter(name => name.toLowerCase().includes(query));
}
