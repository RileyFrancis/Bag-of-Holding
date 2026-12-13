// ─── dice.ts ───
// Rolling and how a roll reads, ported from the root dice.js. A roll is also a
// chat message (`kind: 'roll'`): there is no rolls node, so a roll inherits the
// log's ordering and capped tail. Nothing here talks to Firebase.
import { ABILITIES, PROF_EXPERTISE, SKILLS, type AbilityId } from './constants.ts';
import { getEffectiveAbilityScore } from './effects.ts';
import type { GameData } from './game-data.ts';
import { DICE_FACES } from './rest.ts';
import {
  getAbilityModifier,
  getInitiativeBonus,
  getProficiencyBonus,
  getSaveModifier,
  getSkillModifier,
  getSkillProficiency,
  hasSaveProficiency,
} from './sheet-rules.ts';
import { asRecord } from './untyped.ts';

export const ROLL_HISTORY_LIMIT = 3; // your own rolls the corner keeps
export const DOCK_MOD_LIMIT = 30; // largest modifier, either sign, the dice dock takes
const POOL_GROUP_MAX = 20; // dice of one size in a roll
const ROLL_MOD_MAX = 99; // largest modifier, either sign, on any roll

export type RollMode = 'normal' | 'adv' | 'dis';

// Keyed by the value stored on a roll, so the map is also the set of legal modes.
export const ROLL_MODES: Record<'adv' | 'dis', { label: string; short: string }> = {
  adv: { label: 'Advantage', short: 'Adv' },
  dis: { label: 'Disadvantage', short: 'Dis' },
};

export type DiceGroup = { faces: number; count: number };

// One line of where a modifier came from, for the roll's detail card.
export type RollPart = { label: string; value: number; note?: string };

export type Roll = {
  label: string;
  // The first group, which an older client reads off the chat payload.
  faces: number;
  count: number;
  pool: DiceGroup[] | null;
  mod: number;
  mode: RollMode;
  // Flat, in group order: the Nth value is read against the Nth slot of the groups.
  dice: number[];
  dropped: number[];
  // Which side of an advantage roll won, in roll order; local only.
  keptIndex: number;
  parts: RollPart[];
  // What the roll was for, where something waits on it (initiative); local only.
  kind: string;
  total: number;
};

export type RollSpec = {
  label?: string;
  faces?: number;
  count?: number;
  pool?: DiceGroup[] | null;
  mod?: number;
  parts?: RollPart[];
  kind?: string;
};

export type CritClass = '' | 'crit' | 'fumble';

// ─── ROLLING ───

function isRollMode(mode: unknown): mode is 'adv' | 'dis' {
  return mode === 'adv' || mode === 'dis';
}

function rollOneDie(faces: number, random: () => number): number {
  return 1 + Math.floor(random() * faces);
}

function getPoolTotal(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

// RTDB returns an array when keys are 0…n, an object otherwise, and nothing at all
// when empty (which `dropped` is on every ordinary roll).
function readDiceList(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw as number[];
  return Object.values((raw ?? {}) as object) as number[];
}

// A roll's dice as groups of one size, largest die first. Anything without a `pool`
// (a sheet roll, an older client's line) is its own `faces`/`count`.
export function getRollGroups(roll: unknown): DiceGroup[] {
  const fields = asRecord(roll);
  const raw = fields.pool ? (Array.isArray(fields.pool) ? fields.pool : Object.values(fields.pool as object)) : [];
  const groups = raw
    .map(group => ({ faces: Number(asRecord(group).faces) || 0, count: Number(asRecord(group).count) || 0 }))
    .filter(group => group.faces > 0 && group.count > 0);
  if (groups.length) return groups;
  return [{ faces: Number(fields.faces) || 20, count: Number(fields.count) || 1 }];
}

// Merges repeats, drops unknown sizes and clamps each group, so [d6, d20, d6] is 1d20 + 2d6.
export function normalizeDicePool(pool: readonly { faces: unknown; count: unknown }[]): DiceGroup[] {
  const byFaces = new Map<number, number>();
  pool.forEach(group => {
    const faces = parseInt(String(group.faces), 10);
    if (!DICE_FACES.includes(faces)) return;
    byFaces.set(faces, (byFaces.get(faces) || 0) + (parseInt(String(group.count), 10) || 0));
  });
  return [...byFaces]
    .filter(([, count]) => count > 0)
    .map(([faces, count]) => ({ faces, count: Math.min(POOL_GROUP_MAX, count) }))
    .sort((a, b) => b.faces - a.faces);
}

function rollGroups(groups: DiceGroup[], random: () => number): number[] {
  return groups.flatMap(group => Array.from({ length: group.count }, () => rollOneDie(group.faces, random)));
}

// The die size behind each slot of a flat `dice` list.
export function getGroupFacesList(groups: DiceGroup[]): number[] {
  return groups.flatMap(group => Array(group.count).fill(group.faces));
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  return Math.max(min, Math.min(max, parseInt(String(value), 10) || fallback));
}

// The one way a roll happens. Advantage rolls the whole pool twice and keeps the
// better total. Null when the pool holds no dice.
export function performRoll(
  spec: RollSpec,
  mode: RollMode = 'normal',
  random: () => number = Math.random,
): Roll | null {
  const count = clampInteger(spec.count ?? 1, 1, POOL_GROUP_MAX, 1);
  const mod = clampInteger(spec.mod ?? 0, -ROLL_MOD_MAX, ROLL_MOD_MAX, 0);
  const rollMode: RollMode = isRollMode(mode) ? mode : 'normal';
  const groups = spec.pool ? normalizeDicePool(spec.pool) : [{ faces: spec.faces ?? 20, count }];
  if (!groups.length) return null;

  let dice: number[];
  let dropped: number[] = [];
  let keptIndex = 0;
  if (rollMode === 'normal') {
    dice = rollGroups(groups, random);
  } else {
    const first = rollGroups(groups, random);
    const second = rollGroups(groups, random);
    const isFirstKept =
      rollMode === 'adv' ? getPoolTotal(first) >= getPoolTotal(second) : getPoolTotal(first) <= getPoolTotal(second);
    dice = isFirstKept ? first : second;
    dropped = isFirstKept ? second : first;
    keptIndex = isFirstKept ? 0 : 1;
  }

  return {
    label: spec.label || formatRollFormula({ pool: groups, mod: 0 }),
    faces: groups[0].faces,
    count: groups[0].count,
    pool: groups,
    mod,
    mode: rollMode,
    dice,
    dropped,
    keptIndex,
    parts: spec.parts ?? [],
    kind: spec.kind ?? '',
    total: getPoolTotal(dice) + mod,
  };
}

// A natural 20 or a natural 1, and only on a single d20. Read off the kept die.
export function getRollCritClass(roll: Pick<Roll, 'dice'> & Partial<Roll>): CritClass {
  const groups = getRollGroups(roll);
  if (groups.length !== 1 || groups[0].faces !== 20 || groups[0].count !== 1) return '';
  if (roll.dice[0] === 20) return 'crit';
  if (roll.dice[0] === 1) return 'fumble';
  return '';
}

// ─── HOW A ROLL READS ───

// "Advantage", "Disadvantage", or '' for a straight roll.
export function getRollModeLabel(mode: RollMode): string {
  return isRollMode(mode) ? ROLL_MODES[mode].label : '';
}

// "Adv", "Dis", or ''.
export function getRollModeShortLabel(mode: RollMode): string {
  return isRollMode(mode) ? ROLL_MODES[mode].short : '';
}

// "+3" / "−2", with a true minus sign.
export function formatSigned(n: number): string {
  return (n >= 0 ? '+' : '−') + Math.abs(n);
}

function formatModSuffix(mod: number): string {
  return mod ? ' ' + (mod > 0 ? '+' : '−') + ' ' + Math.abs(mod) : '';
}

// "1d20 + 2d6 + 3": what was asked for, with nothing of the answer in it.
export function formatRollFormula(roll: unknown): string {
  return (
    getRollGroups(roll)
      .map(group => group.count + 'd' + group.faces)
      .join(' + ') + formatModSuffix(Number(asRecord(roll).mod) || 0)
  );
}

// "1d20 (9) + 2d6 (3, 5) + 3", plus whatever advantage discarded.
function formatRollBreakdown(roll: Roll): string {
  const dropped = readDiceList(roll.dropped);
  const dice = readDiceList(roll.dice);
  let at = 0;
  let text =
    getRollGroups(roll)
      .map(group => {
        const values = dice.slice(at, at + group.count);
        at += group.count;
        return group.count + 'd' + group.faces + ' (' + values.join(', ') + ')';
      })
      .join(' + ') + formatModSuffix(roll.mod);
  if (dropped.length) {
    text += ' · dropped ' + (dropped.length > 1 ? dropped.join(', ') + ' = ' + getPoolTotal(dropped) : dropped[0]);
  }
  return text;
}

// The line under the number, shared by the roller's display and the chat card.
export function formatRollDetailLine(roll: Roll): string {
  const bits: string[] = [];
  const crit = getRollCritClass(roll);
  if (crit === 'crit') bits.push('Natural 20');
  if (crit === 'fumble') bits.push('Natural 1');
  const mode = getRollModeLabel(roll.mode);
  if (mode) bits.push(mode);
  bits.push(formatRollBreakdown(roll));
  return bits.join(' · ');
}

// The two whole totals an advantage roll produced, in roll order.
export function getRollPairTotals(roll: Roll): [number, number] {
  const other = getPoolTotal(readDiceList(roll.dropped)) + roll.mod;
  return roll.keptIndex === 1 ? [other, roll.total] : [roll.total, other];
}

// Whether this roll shows two numbers (a mode with something discarded).
export function isRollPaired(roll: Roll): boolean {
  return isRollMode(roll.mode) && readDiceList(roll.dropped).length > 0;
}

// The plain-text form stamped on the chat message as `text`, for a client that
// doesn't know what a roll is. The renderer never reads it.
export function formatRollSentence(roll: Roll): string {
  return '🎲 ' + roll.total + ' ' + roll.label + ' · ' + formatRollDetailLine(roll);
}

// A fake total to tumble past: the same pool rolled again, so it is always a value the roll could produce.
export function rollFakeTotal(roll: Roll, random: () => number = Math.random): number {
  return getPoolTotal(rollGroups(getRollGroups(roll), random)) + roll.mod;
}

// Marks a natural 20 or 1 on one d20 of several, the only way to see which it was.
export function getDieCritClass(faces: number, value: number): CritClass {
  if (faces !== 20) return '';
  if (value === 20) return 'crit';
  if (value === 1) return 'fumble';
  return '';
}

// ─── THE CHAT PAYLOAD ───

// The `roll` field of a chat message: flat and complete, since the renderer at the
// other end works only from this. `parts` stays out; `pool` only for mixed sizes.
export function buildRollPayload(roll: Roll): Record<string, unknown> {
  return {
    label: roll.label,
    total: roll.total,
    mode: roll.mode,
    faces: roll.faces,
    count: roll.count,
    mod: roll.mod,
    ...(roll.pool && roll.pool.length > 1 ? { pool: roll.pool } : {}),
    dice: roll.dice,
    dropped: roll.dropped,
  };
}

// Rebuilds a roll from a chat message, so remote and local rolls share every formatter.
export function buildRollFromMessage(message: unknown): Roll {
  const fields = asRecord(asRecord(message).roll);
  const mode = isRollMode(fields.mode) ? fields.mode : 'normal';
  const groups = fields.pool ? getRollGroups(fields) : null;
  return {
    label: (fields.label as string) || 'Roll',
    total: Number(fields.total) || 0,
    faces: Number(fields.faces) || 20,
    count: Number(fields.count) || 1,
    mod: Number(fields.mod) || 0,
    pool: groups,
    mode,
    dice: readDiceList(fields.dice),
    dropped: readDiceList(fields.dropped),
    keptIndex: 0,
    parts: [],
    kind: '',
  };
}

// ─── ROLLING FROM THE SHEET ───

export type SheetRollKey =
  | { kind: 'skill'; id: string }
  | { kind: 'save'; id: AbilityId }
  | { kind: 'ability'; id: AbilityId }
  | { kind: 'initiative' };

function getAbilityLabel(id: AbilityId): string {
  return ABILITIES.find(ability => ability.id === id)?.label ?? id;
}

// The roll spec for a sheet target, asked of the sheet at the moment of the roll.
// `parts` is the same answer taken apart, for the detail card. Null for an unknown key.
export function getSheetRollSpec(key: SheetRollKey, character: unknown, data: GameData): RollSpec | null {
  const proficiencyBonus = getProficiencyBonus(character);
  const abilityPart = (id: AbilityId): RollPart => ({
    label: getAbilityLabel(id),
    value: getAbilityModifier(character, data, id),
    note: 'score ' + getEffectiveAbilityScore(character, data, id),
  });

  if (key.kind === 'skill') {
    const skill = SKILLS.find(s => s.id === key.id);
    if (!skill) return null;
    const level = getSkillProficiency(character, data, skill.id);
    const parts = [abilityPart(skill.ability as AbilityId)];
    if (level) {
      parts.push({ label: level === PROF_EXPERTISE ? 'Expertise' : 'Proficiency', value: proficiencyBonus * level });
    }
    return { label: skill.label, faces: 20, count: 1, mod: getSkillModifier(character, data, skill), parts };
  }
  if (key.kind === 'save') {
    const parts = [abilityPart(key.id)];
    if (hasSaveProficiency(character, data, key.id)) parts.push({ label: 'Proficiency', value: proficiencyBonus });
    return {
      label: getAbilityLabel(key.id) + ' Save',
      faces: 20,
      count: 1,
      mod: getSaveModifier(character, data, key.id),
      parts,
    };
  }
  if (key.kind === 'ability') {
    return {
      label: getAbilityLabel(key.id) + ' Check',
      faces: 20,
      count: 1,
      mod: getAbilityModifier(character, data, key.id),
      parts: [abilityPart(key.id)],
    };
  }
  return {
    label: 'Initiative',
    faces: 20,
    count: 1,
    mod: getInitiativeBonus(character, data),
    parts: [abilityPart('dex')],
    kind: 'initiative',
  };
}

// The dice dock's roll: the handful plus the modifier, labelled by its formula.
// Null with no dice in the handful.
export function getDockRollSpec(handful: readonly DiceGroup[], mod: number): RollSpec | null {
  const pool = normalizeDicePool(handful);
  if (!pool.length) return null;
  const clampedMod = Math.max(-DOCK_MOD_LIMIT, Math.min(DOCK_MOD_LIMIT, Math.round(mod) || 0));
  return {
    label: formatRollFormula({ pool, mod: clampedMod }),
    pool,
    mod: clampedMod,
    parts: clampedMod ? [{ label: 'Modifier', value: clampedMod }] : [],
  };
}
