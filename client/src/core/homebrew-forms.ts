// ─── homebrew-forms.ts ───
// The homebrew editor's forms, one list of field specs per kind, and the way
// between a saved entry and its form values. Ported from the root
// homebrew-editor.js. A saved entry is shaped like its data file (class `features`
// as in data/classes.json, species `traits`, spells, feats, item templates), so the
// registries read it without translation, in both apps.
import {
  ABILITIES,
  HIT_DIE_SIZES,
  RARITY_LABELS,
  RARITY_ORDER,
  SIZES,
  SKILLS,
  type HomebrewKind,
} from './constants.ts';
import { createZeroCost, normalizeCost } from './cost.ts';
import { FEAT_ARMOR_LABELS, FEAT_CATEGORIES, type GameData } from './game-data.ts';
import type { Homebrew, HomebrewEntry } from './homebrew.ts';
import { DAMAGE_TYPES } from './item-editor.ts';
import type { ItemTemplate } from './item-types.ts';
import { getItemStackSize, isStackable } from './stacking.ts';
import { asRecord, type UnknownRecord } from './untyped.ts';

const DEFAULT_STACK_SIZE = 10; // a newly ticked Stackable starts here
const DEFAULT_CONTAINER_SIZE = 5; // rows and columns of a new container
const DEFAULT_REQUIRED_SCORE = 13; // the lowest score a feat's ability prerequisite asks for
const DEFAULT_INCREASE_MAX = 20; // the score a feat's +1 stops at

export const HOMEBREW_TEXT_MAX = 120; // characters in a one-line field
export const HOMEBREW_PART_NAME_MAX = 80; // characters in a feature or trait name

// What each kind's form covers, for the kind picker.
export const HOMEBREW_KIND_BLURBS: Record<HomebrewKind, string> = {
  class: 'Hit die, proficiencies, and what unlocks at each level',
  subclass: 'A path within a class, with its own level-by-level features',
  species: 'Size, speed, and the traits it grants',
  background: 'Ability scores, skills, a feat, and starting gear',
  feat: 'Prerequisites, an ability score increase, and what it does',
  item: 'Gear, weapons, and wondrous things for the grid',
  spell: 'Level, school, casting details, and who can learn it',
};

// ─── FIELD SPECS ───

// Form values by field key. Kept loose: each kind has its own keys, and a saved
// entry may hold anything.
export type HomebrewValues = UnknownRecord;

// A feature or trait as the form edits it.
export type HomebrewPart = {
  id: string;
  name: string;
  description: string;
  level?: number;
  unlocks?: string[];
};

export type FieldOption = { value: string; label: string };

type FieldBase = {
  key: string;
  label: string;
  isRequired?: boolean;
  // Pairs with the next half-width field on one row, where there is room.
  isHalf?: boolean;
  // Hides the field while false.
  isShown?: (values: HomebrewValues) => boolean;
};

// `levels` is a class progression, `traits` a species' list; both hold HomebrewPart[].
export type HomebrewField = FieldBase &
  (
    | { type: 'text'; placeholder?: string; initial?: string }
    | { type: 'number'; placeholder?: string; initial?: number; min?: number }
    // `hasTags` makes it the tag editor.
    | { type: 'textarea'; placeholder?: string; rows: number; hasTags?: boolean }
    | { type: 'select'; options: FieldOption[]; initial?: string }
    | { type: 'toggle' }
    | { type: 'checks'; options: FieldOption[]; max?: number; initial?: string[] }
    | { type: 'cost' }
    | { type: 'shape' }
    | { type: 'levels'; hasSubclassToggle?: boolean }
    | { type: 'traits' }
  );

function toOptions(values: readonly string[]): FieldOption[] {
  return values.map(value => ({ value, label: value }));
}

const ABILITY_OPTIONS: FieldOption[] = ABILITIES.map(a => ({ value: a.id, label: a.label }));
const SKILL_OPTIONS: FieldOption[] = SKILLS.map(s => ({ value: s.id, label: s.label }));
const SPELL_LEVEL_OPTIONS: FieldOption[] = Array.from({ length: 10 }, (_, level) => ({
  value: String(level),
  label: level ? `Level ${level}` : 'Cantrip',
}));
const DAMAGE_TYPE_OPTIONS: FieldOption[] = [
  { value: '', label: 'None' },
  ...DAMAGE_TYPES.map(type => ({ value: type, label: type[0].toUpperCase() + type.slice(1) })),
];
const SPELL_SCHOOLS = [
  'Abjuration',
  'Conjuration',
  'Divination',
  'Enchantment',
  'Evocation',
  'Illusion',
  'Necromancy',
  'Transmutation',
];
const CLASS_CASTING_OPTIONS: FieldOption[] = [
  { value: 'none', label: 'None' },
  { value: 'full', label: 'Full caster' },
  { value: 'half', label: 'Half caster' },
  { value: 'pact', label: 'Pact Magic' },
];
const SUBCLASS_CASTING_OPTIONS: FieldOption[] = [
  { value: 'none', label: 'None' },
  { value: 'third', label: 'Third caster' },
];

function createNameField(placeholder: string): HomebrewField {
  return { key: 'name', type: 'text', label: 'Name', isRequired: true, isHalf: true, placeholder };
}

const SOURCE_FIELD: HomebrewField = { key: 'source', type: 'text', label: 'Source', isHalf: true, placeholder: 'HB' };

function createDescriptionField(rows: number, placeholder?: string): HomebrewField {
  return { key: 'description', type: 'textarea', hasTags: true, label: 'Description', rows, placeholder };
}

function hasPicks(values: HomebrewValues, key: string, value?: string): boolean {
  const picks = values[key];
  return Array.isArray(picks) && (value === undefined ? picks.length > 0 : picks.includes(value));
}

// ─── THE FORMS ───

function getClassFields(): HomebrewField[] {
  return [
    createNameField('e.g. Chronomancer'),
    SOURCE_FIELD,
    createDescriptionField(3, 'What this class is, in a paragraph. Markdown works.'),
    { key: 'hitDie', type: 'select', label: 'Hit Die', isHalf: true, options: toOptions(HIT_DIE_SIZES), initial: 'd8' },
    // A caster with no slot table of its own borrows the standard one for its type.
    {
      key: 'spellcasting',
      type: 'select',
      label: 'Spellcasting',
      isHalf: true,
      options: CLASS_CASTING_OPTIONS,
      initial: 'none',
    },
    {
      key: 'spellcastingAbility',
      type: 'select',
      label: 'Spellcasting Ability',
      isHalf: true,
      options: ABILITY_OPTIONS,
      initial: 'int',
      isShown: v => v.spellcasting !== 'none',
    },
    { key: 'primaryAbility', type: 'checks', label: 'Primary Ability', options: ABILITY_OPTIONS },
    { key: 'savingThrows', type: 'checks', label: 'Saving Throw Proficiencies', options: ABILITY_OPTIONS, max: 2 },
    {
      key: 'armor',
      type: 'text',
      label: 'Armor Training',
      isHalf: true,
      placeholder: 'Light and Medium armor, Shields',
    },
    { key: 'weapons', type: 'text', label: 'Weapon Proficiencies', isHalf: true, placeholder: 'Simple weapons' },
    { key: 'tools', type: 'text', label: 'Tool Proficiencies', isHalf: true, placeholder: 'None' },
    {
      key: 'skills',
      type: 'text',
      label: 'Skill Proficiencies',
      isHalf: true,
      placeholder: 'Choose 2: Arcana, History, Insight…',
    },
    { key: 'equipment', type: 'textarea', label: 'Starting Equipment', rows: 2 },
    { key: 'features', type: 'levels', label: 'Features by Level', hasSubclassToggle: true },
  ];
}

function getSubclassFields(classNames: string[]): HomebrewField[] {
  return [
    createNameField('e.g. Path of the Storm'),
    {
      key: 'className',
      type: 'select',
      label: 'Class',
      isHalf: true,
      options: toOptions(classNames),
      isRequired: true,
    },
    SOURCE_FIELD,
    // A third caster adds a third of its class level to the Multiclass Spellcaster table.
    {
      key: 'spellcasting',
      type: 'select',
      label: 'Spellcasting',
      isHalf: true,
      options: SUBCLASS_CASTING_OPTIONS,
      initial: 'none',
    },
    createDescriptionField(3),
    { key: 'features', type: 'levels', label: 'Features by Level' },
  ];
}

function getSpeciesFields(): HomebrewField[] {
  return [
    createNameField('e.g. Mothfolk'),
    SOURCE_FIELD,
    { key: 'creatureType', type: 'text', label: 'Creature Type', isHalf: true, initial: 'Humanoid' },
    {
      key: 'size',
      type: 'select',
      label: 'Size',
      isHalf: true,
      options: toOptions([...SIZES, 'Small or Medium']),
      initial: 'Medium',
    },
    { key: 'speed', type: 'number', label: 'Speed (ft.)', isHalf: true, initial: 30, min: 0 },
    createDescriptionField(3),
    { key: 'traits', type: 'traits', label: 'Traits' },
  ];
}

function getBackgroundFields(): HomebrewField[] {
  return [
    createNameField('e.g. Lighthouse Keeper'),
    SOURCE_FIELD,
    createDescriptionField(3),
    { key: 'abilityScores', type: 'checks', label: 'Ability Scores', options: ABILITY_OPTIONS, max: 3 },
    { key: 'skills', type: 'checks', label: 'Skill Proficiencies', options: SKILL_OPTIONS, max: 2 },
    { key: 'feat', type: 'text', label: 'Feat', isHalf: true, placeholder: 'e.g. Alert' },
    { key: 'tools', type: 'text', label: 'Tool Proficiency', isHalf: true, placeholder: "e.g. Navigator's Tools" },
    {
      key: 'equipment',
      type: 'textarea',
      label: 'Equipment',
      rows: 2,
      placeholder: 'Choose A or B: (A) … ; or (B) 50 GP',
    },
  ];
}

function getFeatFields(): HomebrewField[] {
  return [
    createNameField('e.g. Storm Caller'),
    SOURCE_FIELD,
    {
      key: 'category',
      type: 'select',
      label: 'Category',
      isHalf: true,
      options: FEAT_CATEGORIES.map(c => ({ value: c.id, label: c.label })),
      initial: 'general',
    },
    { key: 'reqLevel', type: 'number', label: 'Minimum Level', isHalf: true, min: 0, placeholder: 'None' },
    createDescriptionField(5, 'What the feat does. Markdown works.'),
    { key: 'repeatable', type: 'toggle', label: 'Can be taken more than once' },
    { key: 'hasAbilityIncrease', type: 'toggle', label: 'Increases an ability score by 1' },
    {
      key: 'increaseAbilities',
      type: 'checks',
      label: 'Which Abilities (none ticked means any)',
      options: ABILITY_OPTIONS,
      isShown: v => !!v.hasAbilityIncrease,
    },
    {
      key: 'increaseMax',
      type: 'number',
      label: 'To a Maximum Of',
      initial: DEFAULT_INCREASE_MAX,
      min: 1,
      isShown: v => !!v.hasAbilityIncrease,
    },
    {
      key: 'reqAbilities',
      type: 'checks',
      label: 'Prerequisite: Ability Score (any one of)',
      options: ABILITY_OPTIONS,
    },
    {
      key: 'reqAbilityMin',
      type: 'number',
      label: 'Minimum Score',
      initial: DEFAULT_REQUIRED_SCORE,
      min: 1,
      isShown: v => hasPicks(v, 'reqAbilities'),
    },
    {
      key: 'reqArmor',
      type: 'select',
      label: 'Prerequisite: Armor Training',
      options: [
        { value: '', label: 'None' },
        ...Object.entries(FEAT_ARMOR_LABELS).map(([value, label]) => ({ value, label })),
      ],
      initial: '',
    },
    { key: 'reqSpellcasting', type: 'toggle', label: 'Prerequisite: Spellcasting or Pact Magic' },
    { key: 'reqFightingStyle', type: 'toggle', label: 'Prerequisite: the Fighting Style feature' },
  ];
}

function getItemFields(): HomebrewField[] {
  return [
    createNameField('e.g. Axe of Embers'),
    {
      key: 'rarity',
      type: 'select',
      label: 'Rarity',
      isHalf: true,
      options: RARITY_ORDER.map(rarity => ({ value: rarity, label: RARITY_LABELS[rarity] })),
      initial: 'common',
    },
    SOURCE_FIELD,
    { key: 'tags', type: 'text', label: 'Tags (comma separated)', isHalf: true, placeholder: 'weapon, melee, …' },
    createDescriptionField(3),
    { key: 'cost', type: 'cost', label: 'Cost' },
    { key: 'damage', type: 'text', label: 'Damage', isHalf: true, placeholder: 'e.g. 1d8, 2d6+3' },
    { key: 'damageType', type: 'select', label: 'Damage Type', isHalf: true, options: DAMAGE_TYPE_OPTIONS },
    { key: 'mastery', type: 'text', label: 'Mastery', isHalf: true, placeholder: 'e.g. Sap' },
    { key: 'attunement', type: 'toggle', label: 'Requires attunement' },
    { key: 'stackable', type: 'toggle', label: 'Stackable' },
    {
      key: 'stackSize',
      type: 'number',
      label: 'Units per cell',
      initial: DEFAULT_STACK_SIZE,
      min: 2,
      isShown: v => !!v.stackable,
    },
    { key: 'shape', type: 'shape', label: 'Shape', isShown: v => !v.stackable },
    { key: 'container', type: 'toggle', label: 'Container (holds a grid of its own)' },
    {
      key: 'containerCols',
      type: 'number',
      label: 'Interior columns',
      isHalf: true,
      initial: DEFAULT_CONTAINER_SIZE,
      min: 1,
      isShown: v => !!v.container,
    },
    {
      key: 'containerRows',
      type: 'number',
      label: 'Interior rows',
      isHalf: true,
      initial: DEFAULT_CONTAINER_SIZE,
      min: 1,
      isShown: v => !!v.container,
    },
  ];
}

function getSpellFields(classNames: string[]): HomebrewField[] {
  return [
    createNameField('e.g. Frost Whisper'),
    SOURCE_FIELD,
    { key: 'level', type: 'select', label: 'Level', isHalf: true, options: SPELL_LEVEL_OPTIONS, initial: '1' },
    {
      key: 'school',
      type: 'select',
      label: 'School',
      isHalf: true,
      options: toOptions(SPELL_SCHOOLS),
      initial: 'Evocation',
    },
    { key: 'castingTime', type: 'text', label: 'Casting Time', isHalf: true, initial: 'Action' },
    { key: 'range', type: 'text', label: 'Range', isHalf: true, placeholder: 'e.g. 60 feet' },
    {
      key: 'componentFlags',
      type: 'checks',
      label: 'Components',
      options: [
        { value: 'V', label: 'Verbal' },
        { value: 'S', label: 'Somatic' },
        { value: 'M', label: 'Material' },
      ],
      initial: ['V', 'S'],
    },
    {
      key: 'material',
      type: 'text',
      label: 'Material',
      placeholder: 'e.g. a sliver of ice',
      isShown: v => hasPicks(v, 'componentFlags', 'M'),
    },
    { key: 'duration', type: 'text', label: 'Duration', isHalf: true, initial: 'Instantaneous' },
    createDescriptionField(
      5,
      'What the spell does. Markdown works — put upcasting under **_Using a Higher-Level Spell Slot._**',
    ),
    { key: 'classes', type: 'checks', label: 'Spell Lists', options: toOptions(classNames) },
  ];
}

// A kind's fields, in form order. `classNames` fills the class pickers (getHomebrewClassNames()).
export function getHomebrewFields(kind: HomebrewKind, classNames: string[]): HomebrewField[] {
  switch (kind) {
    case 'class':
      return getClassFields();
    case 'subclass':
      return getSubclassFields(classNames);
    case 'species':
      return getSpeciesFields();
    case 'background':
      return getBackgroundFields();
    case 'feat':
      return getFeatFields();
    case 'item':
      return getItemFields();
    case 'spell':
      return getSpellFields(classNames);
  }
}

// Every class a subclass could belong to, or a spell be on the list of: the registry's
// and this account's own, enabled or not, by name.
export function getHomebrewClassNames(data: GameData, homebrew: Homebrew): string[] {
  const own = Object.values(homebrew.entries).filter(entry => entry.kind === 'class');
  const names = [...data.classes, ...own].map(c => c.name).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

// ─── ENTRY → FORM ───

function getInitialValue(field: HomebrewField): unknown {
  switch (field.type) {
    case 'checks':
      return [...(field.initial ?? [])];
    case 'toggle':
      return false;
    case 'cost':
      return createZeroCost();
    case 'shape':
      return [[1]];
    case 'levels':
    case 'traits':
      return [];
    case 'select':
      return field.initial ?? field.options[0]?.value ?? '';
    case 'textarea':
      return '';
    default:
      return field.initial ?? '';
  }
}

// A saved entry's fields as the form names them, where the two differ.
function readEntryFields(entry: HomebrewEntry): UnknownRecord {
  if (entry.kind === 'item') {
    const template = entry as unknown as ItemTemplate;
    return {
      ...entry,
      tags: (template.tags ?? []).join(', '),
      cost: normalizeCost(entry.cost),
      stackable: isStackable(template),
      stackSize: isStackable(template) ? getItemStackSize(template) : DEFAULT_STACK_SIZE,
      attunement: !!entry.attunement,
      container: !!entry.container,
    };
  }
  if (entry.kind === 'spell') return { ...entry, level: String(entry.level ?? 0) };
  if (entry.kind === 'feat') {
    const requires = asRecord(entry.requires);
    const increase = asRecord(entry.abilityIncrease);
    return {
      ...entry,
      reqLevel: requires.level || '',
      reqAbilities: requires.abilities ?? [],
      reqAbilityMin: requires.abilityMin || DEFAULT_REQUIRED_SCORE,
      reqArmor: requires.armor ?? '',
      reqSpellcasting: !!requires.spellcasting,
      reqFightingStyle: !!requires.fightingStyle,
      repeatable: !!entry.repeatable,
      hasAbilityIncrease: !!entry.abilityIncrease,
      increaseAbilities: increase.abilities ?? [],
      increaseMax: increase.max ?? DEFAULT_INCREASE_MAX,
    };
  }
  return entry;
}

// The form's starting values: each field's default, then what the entry being edited holds.
export function createHomebrewValues(fields: HomebrewField[], entry: HomebrewEntry | null): HomebrewValues {
  const saved = entry ? readEntryFields(entry) : {};
  return Object.fromEntries(
    fields.map(field => [
      field.key,
      saved[field.key] === undefined ? getInitialValue(field) : clonePlainData(saved[field.key]),
    ]),
  );
}

// A deep copy of plain JSON data.
function clonePlainData(value: unknown): unknown {
  return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
}

// ─── FORM → ENTRY ───

function parseCount(value: unknown, fallback: number): number {
  return parseInt(value as string, 10) || fallback;
}

function getStrings(value: unknown): string[] {
  return Array.isArray(value) ? value : [];
}

// An item is saved as a real item template, the shape `state.db` holds.
function buildItemData(v: HomebrewValues): UnknownRecord {
  const template: UnknownRecord = {
    name: v.name,
    rarity: v.rarity,
    source: v.source || 'HB',
    description: v.description,
    tags: String(v.tags ?? '')
      .split(',')
      .map(tag => tag.trim().toLowerCase())
      .filter(Boolean),
    cost: v.cost,
    image: '',
    damage: v.damage || undefined,
    damageType: v.damageType || undefined,
    mastery: v.mastery || undefined,
    attunement: v.attunement || undefined,
    stackSize: v.stackable ? v.stackSize : undefined,
    shape: v.stackable ? [[1]] : v.shape,
    container: v.container || undefined,
    containerRows: v.container ? parseCount(v.containerRows, DEFAULT_CONTAINER_SIZE) : undefined,
    containerCols: v.container ? parseCount(v.containerCols, DEFAULT_CONTAINER_SIZE) : undefined,
  };
  // Undefined keys would survive in the entry object but not a JSON round trip.
  return Object.fromEntries(Object.entries(template).filter(([, value]) => value !== undefined));
}

// A spell gains the `components` string the spell data carries.
function buildSpellData(v: HomebrewValues): UnknownRecord {
  const flags = ['V', 'S', 'M'].filter(flag => getStrings(v.componentFlags).includes(flag));
  const parts = flags.map(flag => (flag === 'M' && v.material ? `M (${v.material})` : flag));
  return { ...v, level: parseCount(v.level, 0), components: parts.join(', ') };
}

// Only the keys data/feats.json uses: the flat prerequisite fields fold into
// `requires`, and the prerequisite text is written from them.
function buildFeatData(v: HomebrewValues): UnknownRecord {
  const inAbilityOrder = (ids: unknown) => ABILITIES.map(a => a.id).filter(id => getStrings(ids).includes(id));
  const requires: UnknownRecord = {};
  const level = parseCount(v.reqLevel, 0);
  if (level > 0) requires.level = level;
  if (hasPicks(v, 'reqAbilities')) {
    requires.abilities = inAbilityOrder(v.reqAbilities);
    requires.abilityMin = parseCount(v.reqAbilityMin, DEFAULT_REQUIRED_SCORE);
  }
  if (v.reqArmor) requires.armor = v.reqArmor;
  if (v.reqSpellcasting) requires.spellcasting = true;
  if (v.reqFightingStyle) requires.fightingStyle = true;

  const feat: UnknownRecord = {
    name: v.name,
    source: v.source || 'HB',
    category: v.category,
    description: v.description,
  };
  if (Object.keys(requires).length) {
    feat.prerequisite = getFeatPrerequisiteText(requires);
    feat.requires = requires;
  }
  if (v.repeatable) feat.repeatable = true;
  if (v.hasAbilityIncrease) {
    feat.abilityIncrease = {
      abilities: inAbilityOrder(v.increaseAbilities),
      max: parseCount(v.increaseMax, DEFAULT_INCREASE_MAX),
    };
  }
  return feat;
}

// "Level 4+, Strength or Dexterity 13+", worded the way data/feats.json words one.
function getFeatPrerequisiteText(requires: UnknownRecord): string {
  const parts: string[] = [];
  if (requires.level) parts.push(`Level ${requires.level}+`);
  if (requires.abilities) {
    const names = getStrings(requires.abilities).map(id => ABILITIES.find(a => a.id === id)?.label ?? id);
    const joined = names.length < 3 ? names.join(' or ') : `${names.slice(0, -1).join(', ')}, or ${names.at(-1)}`;
    parts.push(`${joined} ${requires.abilityMin}+`);
  }
  if (requires.armor) parts.push(`${FEAT_ARMOR_LABELS[requires.armor as string]} Training`);
  if (requires.spellcasting) parts.push('Spellcasting or Pact Magic Feature');
  if (requires.fightingStyle) parts.push('Fighting Style Feature');
  return parts.join(', ');
}

// The form's values as an entry's data, before its id and kind: what the preview
// draws. Nothing is dropped, so a half-written entry still shows.
export function buildHomebrewData(kind: HomebrewKind, values: HomebrewValues): UnknownRecord {
  const named = { ...values, name: String(values.name ?? '').trim() };
  if (kind === 'item') return buildItemData(named);
  if (kind === 'spell') return buildSpellData(named);
  if (kind === 'feat') return buildFeatData(named);
  return named;
}

// Features and traits as saved: named ones only (an unnamed one is a + never filled
// in), by level. A level-1 trait is saved without one, as data/species.json has it.
function cleanParts(parts: HomebrewPart[], isTraits: boolean): HomebrewPart[] {
  return parts
    .map(part => ({ ...part, name: String(part.name ?? '').trim() }))
    .filter(part => part.name)
    .sort((a, b) => (a.level ?? 1) - (b.level ?? 1))
    .map(part => {
      if (!isTraits || (part.level ?? 1) > 1) return part;
      const { level: _level, ...rest } = part;
      return rest;
    });
}

// The entry data to save, or the reason the form can't be saved yet.
export function getHomebrewSaveResult(
  kind: HomebrewKind,
  fields: HomebrewField[],
  values: HomebrewValues,
): { data: UnknownRecord } | { error: string } {
  if (!String(values.name ?? '').trim()) return { error: 'A name is required.' };
  const missing = fields.find(field => field.isRequired && field.key !== 'name' && !values[field.key]);
  if (missing) return { error: `${missing.label} is required.` };
  if (kind === 'item' && values.stackable && !((values.stackSize as number) >= 2)) {
    return { error: 'Units per cell must be a whole number of 2 or more.' };
  }
  const clean = { ...values };
  if (Array.isArray(clean.features)) clean.features = cleanParts(clean.features, false);
  if (Array.isArray(clean.traits)) clean.traits = cleanParts(clean.traits, true);
  return { data: buildHomebrewData(kind, clean) };
}

// A blank feature (at its level) or trait.
export function createHomebrewPart(type: 'feature' | 'trait', level: number): HomebrewPart {
  const id = (type === 'feature' ? 'hbfeat_' : 'hbtrait_') + Math.random().toString(36).slice(2, 9);
  const part: HomebrewPart = { id, name: '', level, description: '' };
  return type === 'feature' ? { ...part, unlocks: [] } : part;
}
