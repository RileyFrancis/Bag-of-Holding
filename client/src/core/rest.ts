// ─── rest.ts ───
// What a short or long rest restores, spending Hit Dice, and the food a long
// rest's camp is stocked from. Ported from the root rest-effects.js and the solo
// half of rest.js; the party's rest (the vote, the GM, pledges) is stage 6's.
//
// Every function takes and returns values; the caller makes sure the character
// is the player's own before writing the result back.
import { type CampaignSettings } from './campaigns.ts';
import type { CharacterMeta } from './character.ts';
import { getEffectiveHpMax } from './effects.ts';
import type { GameData } from './game-data.ts';
import type { InstanceMap, TemplateMap } from './inventory-grid.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import { getAbilityModifier } from './sheet-rules.ts';
import { restoreSpellSlots, SPELL_SLOT_POOLS } from './spell-slots.ts';
import { isStackable } from './stacking.ts';
import { asRecord } from './untyped.ts';

export const DICE_FACES = [4, 6, 8, 10, 12, 20, 100];
const FOOD_CAMP_SUPPLY_FALLBACK = 5; // supplies per unit of a food item with no value of its own

// A character after a rest step, and the HP it gained.
export type HealResult = { character: CharacterMeta; healed: number };

// ─── RESTORING ───

function getHp(character: CharacterMeta): CharacterMeta['hp'] {
  return character.hp ?? { current: 0, max: 0, temp: 0 };
}

// Heals by a percentage of max HP (rounded up), capped at max. A character back
// above 0 HP has their death saves cleared.
function healByPercent(character: CharacterMeta, data: GameData, percent: number): HealResult {
  const hp = getHp(character);
  const max = getEffectiveHpMax(character, data);
  const before = hp.current ?? 0;
  if (max <= 0 || percent <= 0) return { character, healed: 0 };
  const current = Math.min(max, before + Math.ceil((max * percent) / 100));
  const next = { ...character, hp: { ...hp, current } };
  if (current > 0) next.deathSaves = { successes: 0, failures: 0 };
  return { character: next, healed: current - before };
}

// A Short Rest: Pact Magic slots come back, and HP too when the campaign heals a
// fixed percentage. Hit Dice are spent separately.
export function applyShortRestRecovery(
  character: CharacterMeta,
  data: GameData,
  shortRest: CampaignSettings['shortRest'],
): HealResult {
  const restored = { ...character, spellSlotsUsed: restoreSpellSlots(character, ['pact']) };
  if (shortRest.healing !== 'percent') return { character: restored, healed: 0 };
  return healByPercent(restored, data, shortRest.healPercent);
}

// A Long Rest: HP (all, or the campaign's percentage), every spent Hit Die, every
// spell slot, death saves cleared, Temporary HP gone, and one level of Exhaustion off.
export function applyLongRestRecovery(
  character: CharacterMeta,
  data: GameData,
  longRest: CampaignSettings['longRest'],
): CharacterMeta {
  let next = character;
  const max = getEffectiveHpMax(character, data);
  if (longRest.hpRestore === 'percent') next = healByPercent(next, data, longRest.hpPercent).character;
  else if (max > 0) next = { ...next, hp: { ...getHp(next), current: max } };

  // A stacking status is its id repeated, so one level off is one copy removed.
  const statuses = Array.isArray(next.statuses) ? [...next.statuses] : [];
  const exhaustionAt = statuses.indexOf('exhaustion');
  if (exhaustionAt >= 0) statuses.splice(exhaustionAt, 1);

  return {
    ...next,
    hp: { ...getHp(next), temp: 0 },
    hitDice: { ...(next.hitDice ?? {}), spent: 0 },
    deathSaves: { successes: 0, failures: 0 },
    statuses,
    spellSlotsUsed: restoreSpellSlots(next, SPELL_SLOT_POOLS),
  };
}

// ─── HIT DICE ───

export type HitDiceStatus = { faces: number; max: number; spent: number; left: number };

// The die size and how many Hit Dice are left to spend.
export function getHitDiceStatus(character: unknown): HitDiceStatus {
  const hitDice = asRecord(asRecord(character).hitDice);
  const faces = parseInt(String(hitDice.die ?? 'd8').replace(/\D/g, ''), 10);
  const max = Math.max(0, parseInt(hitDice.max as string, 10) || 0);
  const spent = Math.max(0, Math.min(max, parseInt(hitDice.spent as string, 10) || 0));
  return { faces: DICE_FACES.includes(faces) ? faces : 8, max, spent, left: max - spent };
}

// Whether the character is at full HP. An unset maximum (0) never counts as full,
// so healing still works on a sheet without one.
export function isAtFullHp(character: CharacterMeta, data: GameData): boolean {
  const max = getEffectiveHpMax(character, data);
  return max > 0 && (character.hp?.current ?? 0) >= max;
}

// How many of `count` Hit Dice can actually be spent now (0 to the number left).
export function getSpendableHitDice(character: unknown, count: number): number {
  return Math.max(0, Math.min(getHitDiceStatus(character).left, Math.trunc(count) || 0));
}

// Heals by Hit Dice already rolled: each die gives its roll plus the Constitution
// modifier, at least 1, and is marked spent. Null when no die can be spent.
export function applyHitDiceRoll(character: CharacterMeta, data: GameData, dice: number[]): HealResult | null {
  const status = getHitDiceStatus(character);
  const n = getSpendableHitDice(character, dice.length);
  if (!n) return null;
  const con = getAbilityModifier(character, data, 'con');
  const healed = dice.slice(0, n).reduce((sum, d) => sum + Math.max(1, d + con), 0);

  const hp = getHp(character);
  const before = hp.current ?? 0;
  const max = getEffectiveHpMax(character, data);
  const current = max > 0 ? Math.min(max, before + healed) : before + healed;
  const next: CharacterMeta = {
    ...character,
    hp: { ...hp, current },
    hitDice: { ...(character.hitDice ?? {}), spent: status.spent + n },
  };
  if (current > 0) next.deathSaves = { successes: 0, failures: 0 };
  return { character: next, healed: current - before };
}

// `count` rolls of a die with `faces` sides, from `random` in [0, 1).
export function rollDice(faces: number, count: number, random: () => number = Math.random): number[] {
  return Array.from({ length: count }, () => 1 + Math.floor(random() * faces));
}

// ─── SHORT RESTS ───

// Short rests left before the next long rest, out of the campaign's allowance.
export function getShortRestsLeft(perLongRest: number, spent: number): number {
  return Math.max(0, perLongRest - spent);
}

// Camp supplies one resting character needs; 0 when the campaign needs none.
export function getCampSuppliesPerCharacter(longRest: CampaignSettings['longRest']): number {
  return longRest.suppliesRequired ? longRest.suppliesPerCharacter : 0;
}

// ─── CAMP SUPPLIES ───

function hasTag(template: ItemTemplate | undefined, tag: string): boolean {
  return (template?.tags ?? []).some(t => String(t).trim().toLowerCase() === tag);
}

// Whether a template is food: a whole `food` tag, any case. A family header never is.
export function isFoodTemplate(template: ItemTemplate | undefined): boolean {
  return !!template && !template.abstract && hasTag(template, 'food');
}

// Whether an item has gone off.
export function isSpoiledItem(template: ItemTemplate | undefined): boolean {
  return hasTag(template, 'spoiled');
}

// How many camp supplies one unit of a food item is worth.
export function getFoodCampSupplyValue(template: ItemTemplate | undefined): number {
  const n = Number(asRecord(template).campSupplies);
  return Number.isFinite(n) && n >= 0 ? n : FOOD_CAMP_SUPPLY_FALLBACK;
}

export type FoodStockRow = { templateId: string; name: string; units: number; value: number; isSpoiled: boolean };

function getEquippedIds(equipped: Record<string, string | null>): Set<string | null> {
  return new Set(Object.values(equipped ?? {}));
}

function getInstanceUnits(instance: ItemInstance, templates: TemplateMap): number {
  const template = templates[instance.templateId];
  return template && isStackable(template) ? Math.max(1, instance.stackCount ?? 1) : 1;
}

// Every food item carried, one row per item, sorted by name. An equipped item is
// being held, so it is left out.
export function getOwnFoodStock(
  instances: InstanceMap,
  equipped: Record<string, string | null>,
  templates: TemplateMap,
): FoodStockRow[] {
  const equippedIds = getEquippedIds(equipped);
  const byTemplate = new Map<string, FoodStockRow>();
  Object.values(instances).forEach(instance => {
    if (equippedIds.has(instance.id)) return;
    const template = templates[instance.templateId];
    if (!isFoodTemplate(template)) return;
    const row = byTemplate.get(template.id) ?? {
      templateId: template.id,
      name: template.name,
      units: 0,
      value: getFoodCampSupplyValue(template),
      isSpoiled: isSpoiledItem(template),
    };
    row.units += getInstanceUnits(instance, templates);
    byTemplate.set(template.id, row);
  });
  return [...byTemplate.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export type FoodPick = { templateId: string; count: number };

// The instances with the given food taken out, smallest stack first so whole
// cells clear before a big stack is broken into. Null when nothing was taken.
export function consumeFood(
  instances: InstanceMap,
  equipped: Record<string, string | null>,
  templates: TemplateMap,
  picks: FoodPick[],
): InstanceMap | null {
  const equippedIds = getEquippedIds(equipped);
  const next = { ...instances };
  let isChanged = false;
  picks.forEach(({ templateId, count }) => {
    let owed = Math.max(0, Math.trunc(count) || 0);
    const stacks = Object.values(next)
      .filter(instance => !equippedIds.has(instance.id) && instance.templateId === templateId)
      .sort((a, b) => (a.stackCount ?? 1) - (b.stackCount ?? 1));
    for (const instance of stacks) {
      if (!owed) break;
      const units = getInstanceUnits(instance, templates);
      if (units > owed) {
        next[instance.id] = { ...instance, stackCount: units - owed };
        owed = 0;
      } else {
        owed -= units;
        delete next[instance.id];
      }
      isChanged = true;
    }
  });
  return isChanged ? next : null;
}

// A food draft (counts by template id) as picks, clamped to what is carried.
export function getFoodDraftPicks(
  stock: FoodStockRow[],
  counts: Record<string, number>,
): (FoodPick & { value: number; isSpoiled: boolean })[] {
  return stock
    .map(row => ({
      templateId: row.templateId,
      value: row.value,
      isSpoiled: row.isSpoiled,
      count: Math.min(row.units, counts[row.templateId] ?? 0),
    }))
    .filter(pick => pick.count > 0);
}

// The camp supplies a set of picks is worth.
export function getFoodPicksTotal(picks: { count: number; value: number }[]): number {
  return picks.reduce((sum, pick) => sum + pick.count * pick.value, 0);
}
