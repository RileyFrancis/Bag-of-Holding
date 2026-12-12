// ─── campaigns.ts ───
// Campaign bookmarks (the save file's `campaigns` map) and the GM's table rules,
// ported from the root campaigns.js and campaign-settings.js. A bookmark is only
// what the home screen needs before Firebase answers; the party is authoritative.
import { HOMEBREW_KINDS, type HomebrewKind } from './constants.ts';
import { asRecord, isObjectLike } from './untyped.ts';

export const CAMPAIGN_NAME_MAX = 40; // characters
export const CAMPAIGN_SUPPLIES_MAX = 999; // camp supplies per character
export const SHORT_RESTS_MAX = 10; // per long rest

export type CampaignSettings = {
  longRest: {
    suppliesRequired: boolean;
    suppliesPerCharacter: number;
    hpRestore: 'full' | 'percent';
    hpPercent: number;
  };
  shortRest: {
    perLongRest: number;
    healing: 'hitDice' | 'none' | 'percent';
    healPercent: number;
  };
  homebrew: {
    allowPlayerHomebrew: boolean;
    kinds: Record<HomebrewKind, boolean>;
  };
  creation: { abilityMethod: 'pointBuy' | 'rolled' | 'manual' };
  progression: { mode: 'xp' | 'milestone' };
};

export type CampaignBookmark = {
  code: string;
  name: string;
  role: 'gm' | 'player';
  // Which of your characters plays here; null for a GM, or until the campaign is entered.
  characterId: string | null;
  gmName: string;
  memberCount: number;
  lastPlayed: number;
  // The other members' campaign homebrew as last seen at the table.
  sharedHomebrew: unknown[];
  // The GM's rules as last seen at the table, for solo play with this campaign's character.
  settings: CampaignSettings | null;
};

export const CAMPAIGN_SETTINGS_DEFAULTS: CampaignSettings = {
  longRest: { suppliesRequired: true, suppliesPerCharacter: 20, hpRestore: 'full', hpPercent: 100 },
  shortRest: { perLongRest: 2, healing: 'hitDice', healPercent: 25 },
  homebrew: {
    allowPlayerHomebrew: true,
    kinds: Object.fromEntries(HOMEBREW_KINDS.map(kind => [kind.id, true])) as Record<HomebrewKind, boolean>,
  },
  creation: { abilityMethod: 'pointBuy' },
  progression: { mode: 'xp' },
};

// ─── SETTINGS ───

function pickSetting<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function clampSetting(value: unknown, min: number, max: number, fallback: number): number {
  const rounded = Math.round(Number(value));
  return Number.isFinite(rounded) ? Math.max(min, Math.min(max, rounded)) : fallback;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

// A full, valid settings object from anything (a parsed node, a draft, null).
export function normalizeCampaignSettings(raw: unknown): CampaignSettings {
  const defaults = CAMPAIGN_SETTINGS_DEFAULTS;
  const fields = asRecord(raw);
  const longRest = asRecord(fields.longRest ?? {});
  const shortRest = asRecord(fields.shortRest ?? {});
  const homebrew = asRecord(fields.homebrew ?? {});
  const kinds = asRecord(homebrew.kinds);
  return {
    longRest: {
      suppliesRequired: pickBoolean(longRest.suppliesRequired, defaults.longRest.suppliesRequired),
      suppliesPerCharacter: clampSetting(
        longRest.suppliesPerCharacter,
        0,
        CAMPAIGN_SUPPLIES_MAX,
        defaults.longRest.suppliesPerCharacter,
      ),
      hpRestore: pickSetting(longRest.hpRestore, ['full', 'percent'], defaults.longRest.hpRestore),
      hpPercent: clampSetting(longRest.hpPercent, 0, 100, defaults.longRest.hpPercent),
    },
    shortRest: {
      perLongRest: clampSetting(shortRest.perLongRest, 0, SHORT_RESTS_MAX, defaults.shortRest.perLongRest),
      healing: pickSetting(shortRest.healing, ['hitDice', 'none', 'percent'], defaults.shortRest.healing),
      healPercent: clampSetting(shortRest.healPercent, 0, 100, defaults.shortRest.healPercent),
    },
    homebrew: {
      allowPlayerHomebrew: pickBoolean(homebrew.allowPlayerHomebrew, defaults.homebrew.allowPlayerHomebrew),
      // A kind missing from the map is allowed, so a kind added later starts on.
      kinds: Object.fromEntries(HOMEBREW_KINDS.map(kind => [kind.id, kinds[kind.id] !== false])) as Record<
        HomebrewKind,
        boolean
      >,
    },
    creation: {
      abilityMethod: pickSetting(
        asRecord(fields.creation).abilityMethod,
        ['pointBuy', 'rolled', 'manual'],
        defaults.creation.abilityMethod,
      ),
    },
    progression: {
      mode: pickSetting(asRecord(fields.progression).mode, ['xp', 'milestone'], defaults.progression.mode),
    },
  };
}

// The settings in a `parties/<code>/settings` node ({ json }); defaults if it won't parse.
export function parseCampaignSettingsNode(node: unknown): CampaignSettings {
  try {
    return normalizeCampaignSettings(JSON.parse(String(asRecord(node).json ?? '{}')));
  } catch {
    return normalizeCampaignSettings(null);
  }
}

// ─── BOOKMARKS ───

// One bookmark in its current shape; the code is upper-cased.
export function normalizeCampaign(raw: unknown, code?: string): CampaignBookmark {
  const fields = asRecord(raw ?? {});
  return {
    code: String(fields.code ?? code ?? '').toUpperCase(),
    name: String(fields.name ?? '').slice(0, CAMPAIGN_NAME_MAX),
    role: fields.role === 'gm' ? 'gm' : 'player',
    characterId: (fields.characterId as string | null | undefined) ?? null,
    gmName: String(fields.gmName ?? ''),
    memberCount: Number.isFinite(fields.memberCount) ? (fields.memberCount as number) : 0,
    lastPlayed: Number.isFinite(fields.lastPlayed) ? (fields.lastPlayed as number) : 0,
    sharedHomebrew: Array.isArray(fields.sharedHomebrew) ? fields.sharedHomebrew : [],
    settings: fields.settings && isObjectLike(fields.settings) ? normalizeCampaignSettings(fields.settings) : null,
  };
}

// Cleans the saved `campaigns` map into bookmarks keyed by upper-case code.
export function normalizeCampaigns(raw: unknown): Record<string, CampaignBookmark> {
  const bookmarks: Record<string, CampaignBookmark> = {};
  if (!raw || !isObjectLike(raw)) return bookmarks;
  Object.entries(raw).forEach(([code, value]) => {
    const bookmark = normalizeCampaign(value, code);
    if (bookmark.code) bookmarks[bookmark.code] = bookmark;
  });
  return bookmarks;
}
