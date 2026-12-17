// ─── sheet-edit.ts ───
// Editing the character sheet, and what its boxes show beyond the rules'
// numbers: the identity line, the XP bar, proficiency dots and what tags add.
// Ported from the root character-sheet.js. What the rules derive is text;
// only what they can't settle (AC, speed, HP, hit dice) is an input.
import { getClassEntries, type CharacterMeta } from './character.ts';
import { ABILITY_SCORE_MAX, PROF_NONE, PROF_PROFICIENT, type AbilityId } from './constants.ts';
import {
  applyDueItemGrants,
  getEffectProficiencies,
  getEffectProficiency,
  getStatBreakdown,
  type GrantableSlot,
} from './effects.ts';
import type { GameData } from './game-data.ts';
import type { TemplateMap } from './inventory-grid.ts';
import { getXp, getXpLevelSpan } from './sheet-rules.ts';
import { asRecord } from './untyped.ts';

const PROF_TITLES = ['Not proficient', 'Proficient', 'Expertise'];

// The typed stats a `/stat` tag can add to, by the stat id tags name them.
export const SHEET_STAT_INPUTS = [
  { stat: 'ac', path: 'ac', label: 'Armor Class' },
  { stat: 'speed', path: 'speed', label: 'Speed' },
  { stat: 'hp-max', path: 'hp.max', label: 'Max' },
] as const;

// The free-text proficiency fields, and the ref kind whose granted entries each lists.
export const SHEET_PROF_TEXT_FIELDS = [
  { path: 'weaponProf', refKind: 'weapon', label: 'Weapons', placeholder: '' },
  { path: 'toolProf', refKind: 'tool', label: 'Tools', placeholder: '' },
  { path: 'languages', refKind: 'language', label: 'Languages', placeholder: 'Common, Elvish' },
] as const;

export const ARMOR_TRAININGS = [
  { id: 'light', label: 'Light' },
  { id: 'medium', label: 'Medium' },
  { id: 'heavy', label: 'Heavy' },
  { id: 'shields', label: 'Shields' },
] as const;

// ─── PATHS ───

// A dotted path (`hp.current`) read off a character; undefined if absent.
export function readSheetPath(character: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o == null ? o : asRecord(o)[k]), character);
}

// The character with `value` at a dotted path, copying each object on the way
// down and creating any that is missing.
export function setSheetPath<T>(character: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split('.');
  const fields = asRecord(character);
  if (!rest.length) return { ...fields, [head]: value } as T;
  const child = fields[head];
  const base = typeof child === 'object' && child !== null ? child : {};
  return { ...fields, [head]: setSheetPath(base, rest.join('.'), value) } as T;
}

// A number box's typed text as the value it stores: 0 for anything unreadable,
// and an ability score clamped to 0..30.
export function parseSheetNumber(path: string, text: string): number {
  const n = parseInt(text, 10);
  const value = Number.isFinite(n) ? n : 0;
  return path.startsWith('abilities.') ? Math.max(0, Math.min(ABILITY_SCORE_MAX, value)) : value;
}

// ─── COMMITTING ───

// Runs what must follow any sheet edit: Strength's mirror, then any item a pick
// or a level reached is now owed (only the owner's client grants).
export function commitSheetSlot(
  slot: GrantableSlot,
  data: GameData,
  templates: TemplateMap,
  canGrantItems: boolean,
): GrantableSlot {
  const character = { ...slot.character, strength: slot.character.abilities.str };
  const next = { ...slot, character };
  return (canGrantItems ? applyDueItemGrants(next, data, templates) : null) ?? next;
}

// ─── PROFICIENCY DOTS ───

export type ProfDotKind = 'save' | 'skill';

// The dot's next typed value: a save is proficient or not; a skill cycles through expertise.
export function getNextProfValue(kind: ProfDotKind, current: unknown): boolean | number {
  return kind === 'save' ? !current : ((parseInt(current as string, 10) || 0) + 1) % 3;
}

// A dot shows the higher of what it holds and what a tag grants; a granted one
// names its source. Tapping still cycles only the typed value.
export function getProfDotView(
  character: unknown,
  data: GameData,
  kind: ProfDotKind,
  id: string,
): { level: number; isGranted: boolean; title: string } {
  const path = `${kind === 'save' ? 'saveProf' : 'skillProf'}.${id}`;
  const stored = readSheetPath(character, path);
  const typed = kind === 'save' ? (stored ? PROF_PROFICIENT : PROF_NONE) : (stored as number) || PROF_NONE;
  const granted = getEffectProficiency(character, data, kind, id);
  const level = Math.max(typed, granted.level);
  const title = kind === 'save' ? (level ? 'Proficient' : 'Not proficient') : PROF_TITLES[level];
  return {
    level,
    isGranted: granted.level > 0,
    title: granted.level > 0 ? `${title} · from ${granted.labels.join(', ')}` : title,
  };
}

// An armor training box: a granted one is checked, locked, and says where from.
export function getArmorTrainingView(
  character: unknown,
  data: GameData,
  id: string,
): { isChecked: boolean; isGranted: boolean; title: string } {
  const granted = getEffectProficiency(character, data, 'armor', id);
  const isGranted = granted.level > 0;
  return {
    isChecked: isGranted || !!readSheetPath(character, `armorTraining.${id}`),
    isGranted,
    title: isGranted ? `From ${granted.labels.join(', ')}` : '',
  };
}

// ─── WHAT TAGS ADD ───

// A score or stat with what tags add: the total, and the lines saying where each
// part comes from. `isChanged` is false when no tag touches it.
export type StatReadout = { total: number; lines: string[]; isChanged: boolean };

// An ability score's readout, from the typed base.
export function getAbilityReadout(character: CharacterMeta, data: GameData, abilityId: AbilityId): StatReadout {
  const breakdown = getStatBreakdown(character, data, abilityId, character.abilities?.[abilityId] ?? 10);
  return {
    total: breakdown.total,
    lines: [`Base ${breakdown.base}`, ...breakdown.lines],
    isChanged: breakdown.lines.length > 0,
  };
}

// A typed stat's readout (AC, speed, max HP), by the stat id tags use.
export function getStatInputReadout(character: unknown, data: GameData, stat: string, path: string): StatReadout {
  const breakdown = getStatBreakdown(
    character,
    data,
    stat,
    parseInt(readSheetPath(character, path) as string, 10) || 0,
  );
  return {
    total: breakdown.total,
    lines: [`Base ${breakdown.base}`, ...breakdown.lines],
    isChanged: breakdown.lines.length > 0,
  };
}

// "Also: Elvish, Draconic" under a proficiency field, or '' when tags grant none.
export function getGrantedProfNote(
  character: unknown,
  data: GameData,
  refKind: string,
  getName: (refKind: string, id: string) => string,
): { text: string; detail: string } {
  const granted = getEffectProficiencies(character, data, refKind, getName);
  return {
    text: granted.length ? `Also: ${granted.map(g => g.name).join(', ')}` : '',
    detail: granted.map(g => `${g.name} · from ${g.labels.join(', ')}`).join('\n'),
  };
}

// ─── IDENTITY AND EXPERIENCE ───

// The facts under the name, in the order the 2024 sheet prints them. Every fact
// is drawn, blank or not, so a missing one doesn't shuffle the rest.
export function getIdentityFacts(character: CharacterMeta): { label: string; value: string }[] {
  const entries = getClassEntries(character);
  const classes = entries
    .map(e => {
      const level = entries.length > 1 ? ` ${e.level}` : '';
      return e.subclass ? `${e.name}${level} (${e.subclass})` : `${e.name}${level}`;
    })
    .join(' / ');
  return [
    { label: entries.length > 1 ? 'Classes' : 'Class', value: classes },
    { label: 'Species', value: character.race },
    { label: 'Background', value: character.background },
    { label: 'Alignment', value: character.alignment },
    { label: 'Level', value: String(character.level ?? '') },
  ];
}

export type XpBarView = { fill: number; isReady: boolean; current: string; next: string; label: string };

// The bar from this level's threshold toward the next one.
export function getXpBarView(character: unknown): XpBarView {
  const xp = getXp(character);
  const { from, to } = getXpLevelSpan(character);
  return {
    fill: to === null ? 1 : Math.max(0, Math.min(1, (xp - from) / (to - from))),
    isReady: to !== null && xp >= to,
    current: xp.toLocaleString(),
    next: to === null ? 'Max' : to.toLocaleString(),
    label: to === null ? `Experience: ${xp} XP, max level` : `Experience: ${xp} of ${to} XP to the next level`,
  };
}

export type HpBarView = { fill: number; tempFill: number; band: 'high' | 'mid' | 'low'; label: string };

// The hit point bar against the effective maximum: how full, the temporary
// hit points past it, and the band that colours it (above half, down to a quarter, below).
export function getHpBarView(current: number, max: number, temp: number): HpBarView {
  const ratio = max > 0 ? Math.max(0, Math.min(1, current / max)) : 0;
  const tempText = temp > 0 ? `, ${temp} temporary` : '';
  return {
    fill: ratio,
    tempFill: max > 0 ? Math.max(0, Math.min(1 - ratio, temp / max)) : 0,
    band: ratio > 0.5 ? 'high' : ratio > 0.25 ? 'mid' : 'low',
    label: `Hit points ${current} of ${max}${tempText}`,
  };
}

// The line under the XP editor saying how far the next level is.
export function getXpNextLevelNote(character: unknown): string {
  const xp = getXp(character);
  const { level, to } = getXpLevelSpan(character);
  if (to === null) return 'Max level reached.';
  return xp >= to
    ? `Enough XP for level ${level + 1}. Level up in Character Setup.`
    : `${(to - xp).toLocaleString()} XP to level ${level + 1}.`;
}

// XP after adding `delta` (subtracting when `sign` is -1), never below 0; null
// when the typed delta is not a non-zero whole number.
export function getXpAfterDelta(character: unknown, deltaText: string, sign: 1 | -1): number | null {
  const delta = parseInt(deltaText, 10);
  if (!Number.isFinite(delta) || delta === 0) return null;
  return clampXp(getXp(character) + sign * delta);
}

// A typed XP total as stored: a whole number, never below 0.
export function clampXp(value: number): number {
  return Math.max(0, Math.round(value) || 0);
}

// ─── DEATH SAVES ───

// The count after tapping pip `index` (1–3): the pip you're on clears back by one.
export function getNextDeathSaveCount(filled: number, index: number): number {
  return index === filled ? index - 1 : index;
}
