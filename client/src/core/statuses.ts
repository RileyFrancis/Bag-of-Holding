// ─── statuses.ts ───
// The conditions a character is under, ported from the root statuses.js. Two kinds:
//   picked  — `character.statuses`, an id list. A status with `maxLevel` above 1
//             (Exhaustion) stacks: each level is the id repeated, so
//             ['exhaustion', 'exhaustion'] is Exhaustion 2.
//   derived — `derived` in the data file, worked out from what the app already
//             knows (encumbrance). Never saved and never offered in the picker,
//             since a stored copy would go stale the moment an item moved.
import type { GameData, StatusDef } from './game-data.ts';
import type { EncumbranceLevel } from './inventory-grid.ts';
import { asRecord } from './untyped.ts';

// The status with this id, or null.
export function getStatusById(data: GameData, id: string): StatusDef | null {
  return data.statuses.find(s => s.id === id) ?? null;
}

// Whether a status stacks in levels (Exhaustion).
export function isLeveledStatus(status: StatusDef): boolean {
  return status.maxLevel > 1;
}

// The derived statuses for an encumbrance level: only the heavier of the two,
// since Heavily Encumbered already says Encumbered.
export function getDerivedStatusIds(data: GameData, encumbranceLevel: EncumbranceLevel): string[] {
  const key = encumbranceLevel >= 2 ? 'heavilyEncumbered' : encumbranceLevel >= 1 ? 'encumbered' : null;
  return key ? data.statuses.filter(s => s.derived === key).map(s => s.id) : [];
}

function getSavedStatuses(character: unknown): unknown[] {
  const raw = asRecord(character).statuses;
  return Array.isArray(raw) ? raw : [];
}

// Each picked status once, in the order first picked. An id the data doesn't
// know is kept in the save but not drawn.
export function getPickedStatusIds(data: GameData, character: unknown): string[] {
  return [...new Set(getSavedStatuses(character))].filter((id): id is string => {
    const status = typeof id === 'string' ? getStatusById(data, id) : null;
    return !!status && !status.derived;
  });
}

// How many times the id is in the list, capped at the status's own maximum.
export function getStatusLevel(data: GameData, character: unknown, id: string): number {
  const status = getStatusById(data, id);
  if (!status) return 0;
  const count = getSavedStatuses(character).filter(x => x === id).length;
  return Math.min(count, status.maxLevel);
}

type StatusLevels = [string, number][];

function getStatusLevels(data: GameData, character: unknown): StatusLevels {
  return getPickedStatusIds(data, character).map(id => [id, getStatusLevel(data, character, id)]);
}

// Every edit writes the list whole from the levels, which also drops any
// unknown id or over-cap repeat a save carries.
function writeStatusLevels(levels: StatusLevels): string[] {
  return levels.flatMap(([id, n]) => Array<string>(n).fill(id));
}

// The list with one more of `id`: a new status, or the next level of a stacking
// one. Null when nothing changes (unknown, derived, or already at its maximum).
export function addStatus(data: GameData, character: unknown, id: string): string[] | null {
  const status = getStatusById(data, id);
  if (!status || status.derived) return null;
  const levels = getStatusLevels(data, character);
  const entry = levels.find(([x]) => x === id);
  if (!entry) levels.push([id, 1]);
  else if (entry[1] < status.maxLevel) entry[1]++;
  else return null;
  return writeStatusLevels(levels);
}

// The list with one level of `id` taken off (the whole status, if it doesn't stack).
export function removeStatusLevel(data: GameData, character: unknown, id: string): string[] {
  const levels = getStatusLevels(data, character)
    .map(([x, n]): [string, number] => [x, x === id ? n - 1 : n])
    .filter(([, n]) => n > 0);
  return writeStatusLevels(levels);
}

// The list without `id`, at any level.
export function removeStatus(data: GameData, character: unknown, id: string): string[] {
  return writeStatusLevels(getStatusLevels(data, character).filter(([x]) => x !== id));
}

// What a picker row does when tapped: a stacking status adds a level, any other toggles.
export function togglePickerStatus(data: GameData, character: unknown, id: string): string[] | null {
  const status = getStatusById(data, id);
  if (!status) return null;
  const isPicked = getPickedStatusIds(data, character).includes(id);
  if (!isLeveledStatus(status) && isPicked) return removeStatus(data, character, id);
  return addStatus(data, character, id);
}
