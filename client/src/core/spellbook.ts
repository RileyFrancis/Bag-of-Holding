// ─── spellbook.ts ───
// The Spells view's rules: which spells a character may pick, the filter facets
// read off each spell's free text, the class and facet preferences, how the
// Available list is grouped, and the spells homebrew tags grant. Ported from the
// root spells.js. The preferences are device furniture, never saved with a
// character; hiding a class or school never touches `knownSpells`.
import { getGrantedSpellEntries } from './effects.ts';
import type { GameData, SpellDef } from './game-data.ts';
import { getSpellcastingEntries, getSpellLevelLabel, isSpellKnown } from './spell-slots.ts';
import { asRecord } from './untyped.ts';

const TIME_UNIT_MINUTES: Record<string, number> = { round: 0.1, minute: 1, hour: 60, day: 1440 }; // minutes per unit
const ACTION_TAGS = ['Action', 'Bonus Action', 'Reaction'];

export const SPELLBOOK_SORT_MODES = ['class', 'school', 'all'] as const;
export type SpellbookSortMode = (typeof SPELLBOOK_SORT_MODES)[number];

// Schools with a glyph (components/school-glyph.tsx) and a tint (palette.ts), lower-cased.
export const SPELL_SCHOOLS_WITH_GLYPHS = [
  'abjuration',
  'conjuration',
  'divination',
  'enchantment',
  'evocation',
  'illusion',
  'necromancy',
  'transmutation',
] as const;
export type GlyphSchool = (typeof SPELL_SCHOOLS_WITH_GLYPHS)[number];

export type FacetKey = 'schools' | 'castingTimes' | 'components' | 'ranges' | 'durations';

export type SpellbookFacet = {
  key: FacetKey;
  label: string;
  getTags: (spell: SpellDef) => string[];
  getRank: (tag: string) => number;
  // A spell must carry every checked tag (tick M to find spells that need one); the rest match any.
  isAll?: boolean;
  titles?: Record<string, string>;
};

// Each facet boils a spell's free text down to short tags, ranked the way a
// reader thinks of them (Action before 1 minute before 1 hour).
export const SPELLBOOK_FACETS: readonly SpellbookFacet[] = [
  { key: 'schools', label: 'Schools', getTags: s => [s.school || 'Other'], getRank: () => 0 },
  { key: 'castingTimes', label: 'Casting Time', getTags: getCastingTimeTags, getRank: getCastingTimeRank },
  {
    key: 'components',
    label: 'Components',
    getTags: getComponentTags,
    getRank: t => 'VSM'.indexOf(t),
    isAll: true,
    titles: { V: 'Verbal', S: 'Somatic', M: 'Material' },
  },
  { key: 'ranges', label: 'Range', getTags: getRangeTags, getRank: getRangeRank },
  { key: 'durations', label: 'Duration', getTags: getDurationTags, getRank: getDurationRank },
];

export type SpellbookPrefs = Record<FacetKey | 'hiddenClasses' | 'shownExtraClasses', string[]> & {
  sortMode: SpellbookSortMode;
};

// ─── FACETS ───

// "10 minutes" → 10, "1 day" → 1440; null for anything that isn't a span of time.
function getTimeSpanMinutes(text: string): number | null {
  const m = /^(\d+)\s+(round|minute|hour|day)s?$/i.exec(text);
  return m ? parseInt(m[1], 10) * TIME_UNIT_MINUTES[m[2].toLowerCase()] : null;
}

// Sentence case, so "1 Minute" and "1 minute" are one tag.
function toSentenceCase(text: unknown): string {
  const t = String(text ?? '').trim();
  return t ? t[0].toUpperCase() + t.slice(1).toLowerCase() : '';
}

// What's left of a field once its parenthetical and any trailing clause are cut away.
function getLeadingPhrase(text: unknown): string {
  return String(text ?? '')
    .split(/\s*[(,]/)[0]
    .trim();
}

function getCastingTimeTags(spell: SpellDef): string[] {
  const text = String(spell.castingTime ?? '');
  const lead = getLeadingPhrase(text);
  // Action types skip sentence case: the rules capitalise them.
  const action = ACTION_TAGS.find(a => a.toLowerCase() === lead.toLowerCase());
  const tags = [action ?? toSentenceCase(lead)].filter(Boolean);
  if (/\(ritual\)/i.test(text)) tags.push('Ritual');
  return tags;
}

function getCastingTimeRank(tag: string): number {
  const action = ACTION_TAGS.indexOf(tag);
  if (action !== -1) return action;
  if (tag === 'Ritual') return 1e9;
  const minutes = getTimeSpanMinutes(tag);
  return minutes === null ? 1e8 : 10 + minutes;
}

function getComponentTags(spell: SpellDef): string[] {
  const letters = getLeadingPhrase(String(spell.components ?? '').replace(/,/g, ' '));
  return ['V', 'S', 'M'].filter(c => new RegExp('\\b' + c + '\\b').test(letters));
}

function getRangeTags(spell: SpellDef): string[] {
  const tag = toSentenceCase(getLeadingPhrase(spell.range));
  return tag ? [tag] : [];
}

function getRangeRank(tag: string): number {
  if (tag === 'Self') return 0;
  if (tag === 'Touch') return 1;
  const m = /^(\d+)\s+(feet|foot|miles?)$/i.exec(tag);
  if (m) return 10 + parseInt(m[1], 10) * (/^mile/i.test(m[2]) ? 5280 : 1);
  if (tag === 'Sight') return 1e8;
  if (tag === 'Unlimited') return 1e8 + 1;
  return 1e9; // Special, and anything homebrew writes in
}

// Concentration is its own tag beside the span, so "1 minute" finds a minute-long
// spell either way, and "Concentration" finds every one that needs it.
function getDurationTags(spell: SpellDef): string[] {
  const text = String(spell.duration ?? '').trim();
  const needsConcentration = /^concentration/i.test(text);
  const span = text.replace(/^concentration,?\s*/i, '').replace(/^up to\s*/i, '');
  const tags = span ? [toSentenceCase(span)] : [];
  if (needsConcentration) tags.push('Concentration');
  return tags;
}

function getDurationRank(tag: string): number {
  if (tag === 'Instantaneous') return 0;
  if (tag === 'Concentration') return 1e9;
  const minutes = getTimeSpanMinutes(tag);
  if (minutes !== null) return 1 + minutes;
  if (/^until dispelled/i.test(tag)) return 1e7 + tag.length;
  return 1e8;
}

// Whether a spell survives one facet's checked tags; nothing checked filters nothing.
export function doesSpellPassFacet(spell: SpellDef, facet: SpellbookFacet, checked: readonly string[]): boolean {
  if (!checked.length) return true;
  const tags = facet.getTags(spell);
  return facet.isAll ? checked.every(t => tags.includes(t)) : checked.some(t => tags.includes(t));
}

// The chips a facet offers: every tag in the pool, plus any still checked that
// the pool no longer has, or it would keep filtering with no chip left to untick.
export function getFacetOptions(facet: SpellbookFacet, available: SpellDef[], checked: readonly string[]): string[] {
  const tags = new Set(checked);
  available.forEach(spell => facet.getTags(spell).forEach(t => tags.add(t)));
  return [...tags].sort((a, b) => facet.getRank(a) - facet.getRank(b) || a.localeCompare(b));
}

// ─── PREFERENCES ───

// Every list empty: facets are opt-in, and empty class lists already mean
// "only the character's own classes checked".
export function createDefaultSpellbookPrefs(sortMode: SpellbookSortMode = 'class'): SpellbookPrefs {
  return {
    hiddenClasses: [],
    shownExtraClasses: [],
    schools: [],
    castingTimes: [],
    components: [],
    ranges: [],
    durations: [],
    sortMode,
  };
}

// Prefs as stored (any JSON), with anything unreadable dropped.
export function normalizeSpellbookPrefs(raw: unknown): SpellbookPrefs {
  const record = asRecord(raw);
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const sortMode = SPELLBOOK_SORT_MODES.find(m => m === record.sortMode) ?? 'class';
  const prefs = createDefaultSpellbookPrefs(sortMode);
  (Object.keys(prefs) as (keyof SpellbookPrefs)[]).forEach(key => {
    if (key !== 'sortMode') prefs[key] = strings(record[key]);
  });
  return prefs;
}

// Whether no filter narrows the list; the sort mode is not a filter.
export function areSpellbookFiltersDefault(prefs: SpellbookPrefs): boolean {
  return (
    !prefs.hiddenClasses.length && !prefs.shownExtraClasses.length && SPELLBOOK_FACETS.every(f => !prefs[f.key].length)
  );
}

// Prefs with one facet tag checked or unchecked.
export function setFacetChecked(prefs: SpellbookPrefs, key: FacetKey, tag: string, isChecked: boolean): SpellbookPrefs {
  const without = prefs[key].filter(t => t !== tag);
  return { ...prefs, [key]: isChecked ? [...without, tag] : without };
}

// ─── CLASSES ───

// A class box in the filters: own spellcasting classes carry their reach.
export type SpellbookClassRow = { name: string; isOwn: boolean; maxSpellLevel: number };

function isClassNameInList(className: string, names: readonly string[]): boolean {
  const key = className.trim().toLowerCase();
  return names.some(n => n.trim().toLowerCase() === key);
}

// The class boxes: own spellcasting classes first, then every other class the
// spell data knows, since a feat can grant a spell from any class.
export function getSpellbookClassRows(character: unknown, data: GameData): SpellbookClassRow[] {
  const entries = getSpellcastingEntries(character, data);
  const ownNames = new Set(entries.map(e => e.name));
  const allNames = new Set<string>();
  data.spells.forEach(s => s.classes.forEach(c => allNames.add(c)));
  const extra = [...allNames].filter(n => !ownNames.has(n)).sort((a, b) => a.localeCompare(b));
  return [
    ...entries.map(e => ({ name: e.name, isOwn: true, maxSpellLevel: e.maxSpellLevel })),
    ...extra.map(name => ({ name, isOwn: false, maxSpellLevel: 0 })),
  ];
}

// Owned classes are opt-out (`hiddenClasses`), others opt-in (`shownExtraClasses`).
export function isSpellbookClassChecked(prefs: SpellbookPrefs, row: SpellbookClassRow): boolean {
  return row.isOwn ? !prefs.hiddenClasses.includes(row.name) : prefs.shownExtraClasses.includes(row.name);
}

// The classes whose spells are shown. No box checked means every class, so
// unticking the last box never empties the list.
export function getShownSpellbookClassNames(prefs: SpellbookPrefs, rows: SpellbookClassRow[]): Set<string> {
  const checked = rows.filter(r => isSpellbookClassChecked(prefs, r));
  return new Set((checked.length ? checked : rows).map(r => r.name));
}

// Prefs with one class box set.
export function setSpellbookClassChecked(
  prefs: SpellbookPrefs,
  row: SpellbookClassRow,
  isChecked: boolean,
): SpellbookPrefs {
  const key = row.isOwn ? 'hiddenClasses' : 'shownExtraClasses';
  const shouldBeListed = row.isOwn ? !isChecked : isChecked;
  const without = prefs[key].filter(n => n !== row.name);
  return { ...prefs, [key]: shouldBeListed ? [...without, row.name] : without };
}

// Prefs with every class box unticked, which shows every class.
export function clearSpellbookClasses(prefs: SpellbookPrefs, rows: SpellbookClassRow[]): SpellbookPrefs {
  return { ...prefs, hiddenClasses: rows.filter(r => r.isOwn).map(r => r.name), shownExtraClasses: [] };
}

// ─── THE POOL ───

// An owned class is gated by its own slots; any other class grants on a name
// match, or Misty Step (Wizard/Warlock) would read "granted by Wizard" to a low Wizard.
function doesRowGrantSpell(spell: SpellDef, row: SpellbookClassRow): boolean {
  if (!isClassNameInList(row.name, spell.classes)) return false;
  return !row.isOwn || spell.level === 0 || row.maxSpellLevel >= spell.level;
}

// The rows that grant this spell, own classes first.
export function getSpellGrantingClasses(spell: SpellDef, rows: SpellbookClassRow[]): string[] {
  return rows.filter(r => doesRowGrantSpell(spell, r)).map(r => r.name);
}

const byLevelThenName = (a: SpellDef, b: SpellDef) => a.level - b.level || a.name.localeCompare(b.name);

// Every spell some row grants, by level then name. The filters decide only what is shown.
export function getAvailableSpells(data: GameData, rows: SpellbookClassRow[]): SpellDef[] {
  return data.spells.filter(spell => getSpellGrantingClasses(spell, rows).length > 0).sort(byLevelThenName);
}

function doesSpellPassFacets(spell: SpellDef, prefs: SpellbookPrefs): boolean {
  return SPELLBOOK_FACETS.every(f => doesSpellPassFacet(spell, f, prefs[f.key]));
}

// The whole filter: granted by a shown class, and through every facet.
export function doesSpellPassFilters(spell: SpellDef, rows: SpellbookClassRow[], prefs: SpellbookPrefs): boolean {
  const shown = getShownSpellbookClassNames(prefs, rows);
  return doesSpellPassFacets(spell, prefs) && getSpellGrantingClasses(spell, rows).some(c => shown.has(c));
}

export type SpellbookSection = { heading: string | null; spells: SpellDef[] };

// `available` grouped by class (shown ones, in row order), by school, or as one
// list, each by level then name. Only class groups repeat a spell (Guidance under
// Cleric and Druid).
export function getSpellbookSections(
  available: SpellDef[],
  rows: SpellbookClassRow[],
  prefs: SpellbookPrefs,
): SpellbookSection[] {
  const isVisible = (spell: SpellDef) => doesSpellPassFilters(spell, rows, prefs);
  if (prefs.sortMode === 'all') {
    const spells = available.filter(isVisible).sort(byLevelThenName);
    return spells.length ? [{ heading: null, spells }] : [];
  }

  if (prefs.sortMode === 'school') {
    const bySchool = new Map<string, SpellDef[]>();
    available.filter(isVisible).forEach(spell => {
      const school = spell.school || 'Other';
      bySchool.set(school, [...(bySchool.get(school) ?? []), spell]);
    });
    return [...bySchool.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([heading, spells]) => ({ heading, spells: spells.sort(byLevelThenName) }));
  }

  const byClass = new Map<string, SpellDef[]>();
  const shown = getShownSpellbookClassNames(prefs, rows);
  rows.forEach(row => {
    if (shown.has(row.name)) byClass.set(row.name, []);
  });
  available.forEach(spell => {
    if (!doesSpellPassFacets(spell, prefs)) return;
    getSpellGrantingClasses(spell, rows).forEach(name => byClass.get(name)?.push(spell));
  });
  return [...byClass.entries()]
    .filter(([, spells]) => spells.length)
    .map(([heading, spells]) => ({ heading, spells: spells.sort(byLevelThenName) }));
}

// The school's glyph name, or null for a school with none.
export function getSchoolGlyphName(school: string): GlyphSchool | null {
  const key = school.trim().toLowerCase();
  return (SPELL_SCHOOLS_WITH_GLYPHS as readonly string[]).includes(key) ? (key as GlyphSchool) : null;
}

// A picker row's meta line: whichever axis isn't the group heading. A school with
// a glyph shows as the glyph, so only an unrecognised one is written out.
export function getSpellPickerMeta(spell: SpellDef, rows: SpellbookClassRow[], prefs: SpellbookPrefs): string {
  const schoolText = getSchoolGlyphName(spell.school) ? '' : spell.school;
  if (prefs.sortMode === 'class') return schoolText;
  return [schoolText, getSpellGrantingClasses(spell, rows).join(', ')].filter(Boolean).join(' · ');
}

// A row outside the filters: its level and the classes that grant it.
export function getOutsideSpellMeta(spell: SpellDef, rows: SpellbookClassRow[]): string {
  return [
    spell.level === 0 ? 'Cantrip' : getSpellLevelLabel(spell.level).replace(' Level', ''),
    getSpellGrantingClasses(spell, rows).join(', '),
  ]
    .filter(Boolean)
    .join(' · ');
}

// ─── WHAT THE CHARACTER CASTS ───

export type GrantedSpell = { spell: SpellDef; label: string };

// The spells tags grant that still exist, by level then name: always prepared,
// never counted against the class tables.
export function getGrantedSpells(character: unknown, data: GameData): GrantedSpell[] {
  const byId = new Map(data.spells.map(s => [s.id, s]));
  return getGrantedSpellEntries(character, data)
    .map(g => ({ spell: byId.get(g.spellId), label: g.label }))
    .filter((g): g is GrantedSpell => !!g.spell)
    .sort((a, b) => byLevelThenName(a.spell, b.spell));
}

// The picked spells still in the pool, granted ones left out (they list under Granted).
export function getChosenSpells(character: unknown, available: SpellDef[], granted: GrantedSpell[]): SpellDef[] {
  const grantedIds = new Set(granted.map(g => g.spell.id));
  return available.filter(s => isSpellKnown(character, s.id) && !grantedIds.has(s.id));
}

// The note where the class list would be with no spellcasting class.
export function getNoCasterNote(classNames: string[]): string {
  return classNames.length
    ? `No known spellcasting class among ${classNames.map(n => `“${n}”`).join(', ')}.`
    : 'Add a class in Character Setup to see its spells.';
}

// The spell's line in a cast notice: "Mira casts Fireball at 4th level (upcast)."
export function getCastSentence(casterName: string, spell: SpellDef, castLevelText: string | null): string {
  return `${casterName} casts ${spell.name}${castLevelText ? ` at ${castLevelText}` : ''}.`;
}
