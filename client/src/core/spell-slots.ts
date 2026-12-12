// ─── spell-slots.ts ───
// Spell slots, Pact Magic, spell picks and casting options. Ported from the root
// spells.js.
//
// A class's slot table (spell-slots.json) is indexed by its OWN level. A class
// with no table of its own borrows the standard one for its caster type, so a
// homebrew caster still gets slots. The blended total follows the Multiclass
// Spellcaster table; Pact Magic is its own pool and is never blended in.
// `character.spellSlotsUsed` stores slots SPENT, never slots left, so a level-up's
// new slot arrives fresh.
import { getClassEntries, type CharacterMeta } from './character.ts';
import {
  findClassByName,
  findSubclassByName,
  type GameData,
  type SlotsByLevel,
  type SpellDef,
  type SpellSlotClass,
} from './game-data.ts';
import { asRecord } from './untyped.ts';

// The slot table a class with none of its own borrows, by caster type.
const BORROWED_SLOT_TABLE_CLASS: Partial<Record<string, string>> = { full: 'Wizard', half: 'Paladin', pact: 'Warlock' };

export type SlotPool = 'slots' | 'pact';
export const SPELL_SLOT_POOLS: readonly SlotPool[] = ['slots', 'pact'];

const NO_SLOTS = [0, 0, 0, 0, 0, 0, 0, 0, 0];

// ─── TABLES ───

// 'full' | 'half' | 'pact' | 'none', from the class registry; 'none' for a class it lacks.
export function getClassSpellcastingType(data: GameData, className: unknown): string {
  return findClassByName(data, className)?.spellcasting ?? 'none';
}

// A class's slot table: its own (trimmed, case-insensitive name match), else the
// standard one for its caster type, else null.
export function findSpellSlotClass(data: GameData, className: unknown): SpellSlotClass | null {
  const key = String(className ?? '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  const own = data.spellSlotClasses.find(c => c.name.toLowerCase() === key);
  if (own) return own;
  const borrowed = BORROWED_SLOT_TABLE_CLASS[getClassSpellcastingType(data, className)];
  return borrowed ? (data.spellSlotClasses.find(c => c.name === borrowed) ?? null) : null;
}

// The nearest level at or below `level` that a table has; a hand-authored table need not be dense.
function getSlotsAtOrBelow(slotsByLevel: SlotsByLevel, level: number): number[] {
  for (let l = level; l >= 1; l--) {
    if (slotsByLevel[l]) return slotsByLevel[l];
  }
  return NO_SLOTS;
}

// The slots [1st..9th] for a class at a level, or null when it has no table.
export function getSpellSlotsForClass(data: GameData, className: unknown, level: unknown): number[] | null {
  const def = findSpellSlotClass(data, className);
  if (!def) return null;
  const lvl = Math.max(1, Math.min(20, parseInt(level as string, 10) || 1));
  return getSlotsAtOrBelow(def.slotsByLevel, lvl);
}

// The character's classes that have a slot table, each with its own slots and the
// highest spell level they reach (0 = cantrips only).
export function getSpellcastingEntries(
  character: unknown,
  data: GameData,
): { name: string; level: number; slots: number[]; maxSpellLevel: number }[] {
  return getClassEntries(character)
    .filter(e => findSpellSlotClass(data, e.name))
    .map(e => {
      const slots = getSpellSlotsForClass(data, e.name, e.level)!;
      let maxSpellLevel = 0;
      slots.forEach((n, i) => {
        if (n > 0) maxSpellLevel = i + 1;
      });
      return { name: e.name, level: e.level, slots, maxSpellLevel };
    });
}

// The Multiclass Spellcaster level, read off RAW class entries: a third-caster
// subclass (Eldritch Knight) adds levels with no slot table of its own. Each
// class is floored BEFORE summing: Paladin 3 / Ranger 3 is 1 + 1 = 2, not 3.
export function getMulticlassCasterLevel(data: GameData, rawEntries: unknown[] | null | undefined): number {
  let level = 0;
  (rawEntries ?? []).forEach(raw => {
    const e = asRecord(raw);
    const lvl = Math.max(0, parseInt(e.level as string, 10) || 0);
    const def = findClassByName(data, e.name);
    if (!def || !lvl) return;
    if (def.spellcasting === 'full') level += lvl;
    else if (def.spellcasting === 'half') level += Math.floor(lvl / 2);
    else if (findSubclassByName(def, e.subclass)?.spellcasting === 'third') level += Math.floor(lvl / 3);
  });
  return level;
}

// The slots for a blended caster level.
export function getMulticlassSpellSlots(data: GameData, casterLevel: number): number[] {
  return getSlotsAtOrBelow(data.multiclassSlots, Math.max(0, Math.min(20, casterLevel)));
}

// The character's ordinary slot pool, from the Multiclass Spellcaster table.
export function getCharacterSpellSlots(character: unknown, data: GameData): number[] {
  return getMulticlassSpellSlots(data, getMulticlassCasterLevel(data, getClassEntries(character)));
}

// Pact Magic: the first Pact Magic class alone, at its own level; null without one.
export function getPactMagicSlots(character: unknown, data: GameData): number[] | null {
  const entry = getClassEntries(character).find(e => getClassSpellcastingType(data, e?.name) === 'pact');
  if (!entry || !(parseInt(entry.level as unknown as string, 10) > 0)) return null;
  return getSpellSlotsForClass(data, entry.name, entry.level);
}

// Whether any class gives Spellcasting or Pact Magic: a slot of its own, or
// caster levels from a subclass with no table (Eldritch Knight).
export function hasSpellcastingFeature(character: unknown, data: GameData): boolean {
  if (getSpellcastingEntries(character, data).some(e => e.slots.some(n => n > 0))) return true;
  if (getPactMagicSlots(character, data)?.some(n => n > 0)) return true;
  return getMulticlassCasterLevel(data, getClassEntries(character)) > 0;
}

// Whether this character's Spells view is offered. On unless set false.
export function isSpellSheetEnabled(character: unknown): boolean {
  return asRecord(character).spellsEnabled !== false;
}

// ─── PICKS ───

// How many more cantrips and levelled spells the character may still pick: the
// class tables' Cantrips and Prepared columns, summed across classes, less what
// `knownSpells` already holds. Never negative.
export function getSpellChoiceShortfall(character: unknown, data: GameData): { cantrips: number; spells: number } {
  let cantripLimit = 0;
  let spellLimit = 0;
  getClassEntries(character).forEach(e => {
    const def = findSpellSlotClass(data, e.name);
    if (!def) return;
    const i = Math.max(1, Math.min(20, parseInt(e.level as unknown as string, 10) || 1)) - 1;
    cantripLimit += def.cantripsByLevel?.[i] ?? 0;
    spellLimit += def.preparedByLevel?.[i] ?? 0;
  });
  if (!cantripLimit && !spellLimit) return { cantrips: 0, spells: 0 };

  // Ids whose spell is gone (homebrew switched off) count for nothing.
  const levelById = new Map(data.spells.map(s => [s.id, s.level]));
  let cantrips = 0;
  let spells = 0;
  const known = asRecord(character).knownSpells;
  (Array.isArray(known) ? known : []).forEach(id => {
    if (!levelById.has(id)) return;
    if (levelById.get(id) === 0) cantrips++;
    else spells++;
  });
  return { cantrips: Math.max(0, cantripLimit - cantrips), spells: Math.max(0, spellLimit - spells) };
}

// "Choose 2 more cantrips and 1 more spell.", or '' when nothing is owed.
export function getSpellShortfallText(shortfall: { cantrips: number; spells: number }): string {
  const parts: string[] = [];
  if (shortfall.cantrips) parts.push(`${shortfall.cantrips} more cantrip${shortfall.cantrips === 1 ? '' : 's'}`);
  if (shortfall.spells) parts.push(`${shortfall.spells} more spell${shortfall.spells === 1 ? '' : 's'}`);
  return parts.length ? `Choose ${parts.join(' and ')}.` : '';
}

// Whether the character has picked this spell; availability is a separate question.
export function isSpellKnown(character: unknown, spellId: string): boolean {
  const known = asRecord(character).knownSpells;
  return Array.isArray(known) && known.includes(spellId);
}

// `knownSpells` with one spell added, or taken off if already there.
export function toggleKnownSpell(knownSpells: unknown, spellId: string): string[] {
  const known = Array.isArray(knownSpells) ? knownSpells.slice() : [];
  const at = known.indexOf(spellId);
  if (at === -1) known.push(spellId);
  else known.splice(at, 1);
  return known;
}

// ─── CASTING ───

// Slots spent at one level of a pool.
export function getSpellSlotsUsed(character: unknown, pool: SlotPool, level: number): number {
  // An array, or the object RTDB reads a sparse array back as.
  const used = asRecord(asRecord(asRecord(character).spellSlotsUsed)[pool]);
  const n = parseInt(used[String(level - 1)] as string, 10);
  return n > 0 ? n : 0;
}

// Slots left at one level of a pool with `total` slots.
export function getSpellSlotsLeft(character: unknown, pool: SlotPool, level: number, total: number): number {
  return Math.max(0, total - getSpellSlotsUsed(character, pool, level));
}

// `spellSlotsUsed` with one level's spent count set. Rewritten whole as a dense
// nine-number array: RTDB reads a sparse one back as an object.
export function setSpellSlotsUsed(
  character: Pick<CharacterMeta, 'spellSlotsUsed'>,
  pool: SlotPool,
  level: number,
  used: number,
): CharacterMeta['spellSlotsUsed'] {
  const arr = Array.from({ length: 9 }, (_, i) => getSpellSlotsUsed(character, pool, i + 1));
  arr[level - 1] = Math.max(0, used);
  return { ...(character.spellSlotsUsed ?? {}), [pool]: arr };
}

// `spellSlotsUsed` with one level's slots-left set (clamped to 0..total).
export function setSpellSlotsLeft(
  character: Pick<CharacterMeta, 'spellSlotsUsed'>,
  pool: SlotPool,
  level: number,
  total: number,
  left: number,
): CharacterMeta['spellSlotsUsed'] {
  return setSpellSlotsUsed(character, pool, level, total - Math.max(0, Math.min(total, left)));
}

// `spellSlotsUsed` with the given pools refilled: both for a Long Rest, Pact
// Magic only for a Short Rest.
export function restoreSpellSlots(
  character: Pick<CharacterMeta, 'spellSlotsUsed'>,
  pools: readonly SlotPool[],
): CharacterMeta['spellSlotsUsed'] {
  const next = { ...(character.spellSlotsUsed ?? {}) };
  pools.forEach(pool => {
    next[pool] = Array(9).fill(0);
  });
  return next;
}

export type CastOption = { pool: SlotPool; level: number; total: number; left: number };

// Every slot this spell could be cast with: any at or above its own level, in
// either pool. Lowest level first, the ordinary pool before Pact Magic at the
// same level. A cantrip has none.
export function getCastOptions(character: unknown, data: GameData, spell: Pick<SpellDef, 'level'>): CastOption[] {
  if (!(spell.level > 0)) return [];
  const pools: Record<SlotPool, number[]> = {
    slots: getCharacterSpellSlots(character, data),
    pact: getPactMagicSlots(character, data) ?? [],
  };
  const opts: CastOption[] = [];
  SPELL_SLOT_POOLS.forEach(pool =>
    pools[pool].forEach((total, i) => {
      const level = i + 1;
      if (total > 0 && level >= spell.level) {
        opts.push({ pool, level, total, left: getSpellSlotsLeft(character, pool, level, total) });
      }
    }),
  );
  return opts.sort((a, b) => a.level - b.level || Number(a.pool === 'pact') - Number(b.pool === 'pact'));
}

// What a plain click spends: the cheapest slot that still has one left. For a
// Warlock that's the pact slot at its own level.
export function getDefaultCastOption(options: CastOption[]): CastOption | null {
  return options.find(o => o.left > 0) ?? null;
}

// "Cantrips", "1st Level", "4th Level": a spell level's heading.
export function getSpellLevelLabel(level: number): string {
  if (level === 0) return 'Cantrips';
  const suffix = level === 1 ? 'st' : level === 2 ? 'nd' : level === 3 ? 'rd' : 'th';
  return `${level}${suffix} Level`;
}

// "4th level", plus where the slot came from when that's not obvious.
export function getCastLevelText(level: number, baseLevel: number, isPactSlot: boolean): string {
  if (!(level > 0)) return 'Cantrip';
  const text = getSpellLevelLabel(level).replace(' Level', ' level');
  const notes = [level > baseLevel ? 'upcast' : '', isPactSlot ? 'Pact Magic' : ''].filter(Boolean);
  return notes.length ? `${text} (${notes.join(', ')})` : text;
}
