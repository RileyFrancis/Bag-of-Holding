// ─── sheet-rules.ts ───
// What the rules derive on the character sheet: ability modifiers, proficiency
// bonus, skills, saves, passive Perception and initiative. Ported from the root
// character-sheet.js. Scores always come through effects (base + tags).
import { PROF_NONE, SKILLS, type AbilityId, type Skill } from './constants.ts';
import { getEffectiveAbilityScore, getEffectProficiency, getStatBreakdown } from './effects.ts';
import type { GameData } from './game-data.ts';
import { asRecord } from './untyped.ts';

// Total XP needed to reach each level (index 0 = level 1), from the 2024 rules.
export const XP_LEVEL_THRESHOLDS = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000,
  265000, 305000, 355000,
];

// The modifier for a score: (score − 10) / 2, rounded down.
export function getModifierForScore(score: number): number {
  return Math.floor((score - 10) / 2);
}

// A character's modifier for one ability, tags included.
export function getAbilityModifier(character: unknown, data: GameData, abilityId: AbilityId): number {
  return getModifierForScore(getEffectiveAbilityScore(character, data, abilityId));
}

// From the TOTAL level: +2 at level 1, stepping every four levels.
export function getProficiencyBonus(character: unknown): number {
  const level = Math.max(1, Math.min(20, parseInt(asRecord(character).level as string, 10) || 1));
  return 2 + Math.floor((level - 1) / 4);
}

// A skill's proficiency level (0 none, 1 proficient, 2 expertise): the higher of
// the sheet's dot and what a tag grants.
export function getSkillProficiency(character: unknown, data: GameData, skillId: string): number {
  const typed = (asRecord(asRecord(character).skillProf)[skillId] as number | undefined) ?? PROF_NONE;
  return Math.max(typed, getEffectProficiency(character, data, 'skill', skillId).level);
}

// Whether the character is proficient in an ability's saving throw, by the dot or a tag.
export function hasSaveProficiency(character: unknown, data: GameData, abilityId: AbilityId): boolean {
  return (
    !!asRecord(asRecord(character).saveProf)[abilityId] ||
    getEffectProficiency(character, data, 'save', abilityId).level > 0
  );
}

// A skill's total modifier; takes the SKILLS entry, not its id.
export function getSkillModifier(character: unknown, data: GameData, skill: Skill): number {
  return (
    getAbilityModifier(character, data, skill.ability) +
    getProficiencyBonus(character) * getSkillProficiency(character, data, skill.id)
  );
}

// An ability's saving throw modifier.
export function getSaveModifier(character: unknown, data: GameData, abilityId: AbilityId): number {
  return (
    getAbilityModifier(character, data, abilityId) +
    (hasSaveProficiency(character, data, abilityId) ? getProficiencyBonus(character) : 0)
  );
}

// 10 + Perception, then any tag that changes it.
export function getPassivePerception(character: unknown, data: GameData): number {
  const perception = SKILLS.find(s => s.id === 'perception')!;
  const base = 10 + getSkillModifier(character, data, perception);
  return getStatBreakdown(character, data, 'passive-perception', base).total;
}

// The initiative modifier: Dexterity, then any tag that changes it.
export function getInitiativeBonus(character: unknown, data: GameData): number {
  return getStatBreakdown(character, data, 'initiative', getAbilityModifier(character, data, 'dex')).total;
}

// "+3", "-1", "+0".
export function formatModifier(n: number): string {
  return (n >= 0 ? '+' : '-') + Math.abs(n);
}

// The character's XP, never negative.
export function getXp(character: unknown): number {
  return Math.max(0, parseInt(asRecord(character).xp as string, 10) || 0);
}

// The character's level and its XP span: where it starts, and where the next
// level starts (null at level 20). Read off the level, not worked out from the
// XP, since levelling up is the player's call.
export function getXpLevelSpan(character: unknown): { level: number; from: number; to: number | null } {
  const level = Math.max(1, Math.min(20, parseInt(asRecord(character).level as string, 10) || 1));
  return { level, from: XP_LEVEL_THRESHOLDS[level - 1], to: XP_LEVEL_THRESHOLDS[level] ?? null };
}
