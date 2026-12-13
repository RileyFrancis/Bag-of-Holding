// ─── homebrew-access.ts ───
// Who can use which homebrew, and the party's shared homebrew, ported from the root
// homebrew-share.js and campaign-settings.js. `homebrew.enabled[key]` names the
// characters and campaigns a node is enabled for; a file is enabled for its own
// targets and every enclosing folder's.
//   • A character: usable on that character only (published with them when seated,
//     so viewers of their sheet see it too).
//   • A campaign: usable by everyone at that table, via `parties/<code>/homebrew/<uid>`,
//     each member's node one JSON string { campaign: [...], character: [...] }.
// The GM's settings then narrow it. This is pacing, not security.
import { getCustomItemTemplates, isLiveStateOwnCharacter, type AppState } from './app-state.ts';
import { normalizeCampaignSettings, type CampaignSettings } from './campaigns.ts';
import type { Homebrew, HomebrewEnableTargets, HomebrewEntry } from './homebrew.ts';
import type { ItemTemplate } from './item-types.ts';
import { asRecord } from './untyped.ts';

export type HomebrewFile = {
  key: string;
  kind: string;
  name: string;
  // Who carries a custom item, comma-separated; '' for an entry.
  detail: string;
  template?: ItemTemplate;
  entryId?: string;
};

type AccessList = keyof HomebrewEnableTargets;

// ─── ENABLEMENT ───

// The targets a node is enabled for itself (not through a folder).
export function getHomebrewAccess(homebrew: Homebrew, key: string): HomebrewEnableTargets {
  const access = homebrew.enabled[key];
  return { characters: access?.characters ?? [], campaigns: access?.campaigns ?? [] };
}

// The store with one target turned on or off for a node; a node enabled for nothing drops its entry.
export function setHomebrewAccess(
  homebrew: Homebrew,
  key: string,
  list: AccessList,
  target: string,
  isEnabled: boolean,
): Homebrew {
  const current = getHomebrewAccess(homebrew, key);
  const next = {
    ...current,
    [list]: isEnabled ? [...new Set(current[list].concat(target))] : current[list].filter(x => x !== target),
  };
  const enabled = { ...homebrew.enabled };
  if (next.characters.length || next.campaigns.length) enabled[key] = next;
  else delete enabled[key];
  return { ...homebrew, enabled };
}

// The folder a node sits in, or null at the top level.
export function getHomebrewParentId(homebrew: Homebrew, key: string): string | null {
  if (homebrew.folders[key]) return homebrew.folders[key].parentId ?? null;
  return homebrew.placement[key] ?? null;
}

// The folders a node sits in, nearest first.
function getHomebrewAncestors(homebrew: Homebrew, key: string): string[] {
  const ancestors: string[] = [];
  for (let parent = getHomebrewParentId(homebrew, key); parent; parent = homebrew.folders[parent]?.parentId ?? null) {
    if (ancestors.includes(parent)) break; // normalizeHomebrew() cuts loops; belt and braces
    ancestors.push(parent);
  }
  return ancestors;
}

// Every target a node is enabled for, mapped to the node that gave it (itself or the
// nearest folder), so a row can say "via Weapons".
export function getHomebrewEffectiveAccess(
  homebrew: Homebrew,
  key: string,
): { characters: Map<string, string>; campaigns: Map<string, string> } {
  const effective = { characters: new Map<string, string>(), campaigns: new Map<string, string>() };
  [key, ...getHomebrewAncestors(homebrew, key)].forEach(node => {
    const access = getHomebrewAccess(homebrew, node);
    access.characters.forEach(id => {
      if (!effective.characters.has(id)) effective.characters.set(id, node);
    });
    access.campaigns.forEach(code => {
      if (!effective.campaigns.has(code)) effective.campaigns.set(code, node);
    });
  });
  return effective;
}

// ─── THE ACCOUNT'S HOMEBREW ───

// Every homebrew file the account has: each custom item carried by any character
// (keyed `item:<id>`, named for whoever carries it) and each stored entry.
export function collectHomebrewFiles(state: AppState, defaultItemIds: ReadonlySet<string>): HomebrewFile[] {
  const files = new Map<string, HomebrewFile>();
  const items = new Map<string, { template: ItemTemplate; owners: string[] }>();

  Object.values(state.characters).forEach(slot => {
    const isLive = slot.character.id === state.activeCharacterId && isLiveStateOwnCharacter(state);
    const db = isLive ? getCustomItemTemplates(state.db, state.instances, defaultItemIds) : (slot.db ?? {});
    const owner = isLive ? state.character.name : slot.character.name;
    Object.values(db).forEach(template => {
      if (!template || !template.id || template.variantOf || asRecord(template)._homebrew) return;
      const seen = items.get(template.id) ?? { template, owners: [] };
      if (!seen.owners.includes(owner)) seen.owners.push(owner);
      items.set(template.id, seen);
    });
  });

  items.forEach(({ template, owners }, id) => {
    const key = 'item:' + id;
    files.set(key, { key, kind: 'item', name: template.name || 'Untitled item', detail: owners.join(', '), template });
  });
  Object.values(state.homebrew.entries).forEach(entry => {
    files.set(entry.id, { key: entry.id, kind: entry.kind, name: entry.name, detail: '', entryId: entry.id });
  });
  return [...files.values()];
}

// The account's own homebrew enabled for a character or any of the campaigns.
function getOwnHomebrewEnabledFor(
  state: AppState,
  defaultItemIds: ReadonlySet<string>,
  target: { characterId?: string | null; campaignCodes?: string[] },
): HomebrewEntry[] {
  const { characterId = null, campaignCodes = [] } = target;
  return collectHomebrewFiles(state, defaultItemIds)
    .map(file => ({
      key: file.key,
      entry: file.template
        ? ({ ...file.template, kind: 'item' } as unknown as HomebrewEntry)
        : state.homebrew.entries[file.entryId as string],
    }))
    .filter(({ key, entry }) => {
      if (!entry) return false;
      const effective = getHomebrewEffectiveAccess(state.homebrew, key);
      return (
        (!!characterId && effective.characters.has(characterId)) ||
        campaignCodes.some(code => effective.campaigns.has(code))
      );
    })
    .map(({ entry }) => entry);
}

// ─── CAMPAIGN SETTINGS ───

// One campaign's rules as last seen: live when seated there, else the bookmark's copy.
export function getCampaignSettings(state: AppState, code: string): CampaignSettings {
  if (state.party.active && state.party.code === code && state.party.settings) return state.party.settings;
  return normalizeCampaignSettings(state.campaigns[code]?.settings);
}

// The rules the live character plays by: the table it sits at, else the most
// recently played campaign it's seated in, else the defaults.
export function getActiveCampaignSettings(state: AppState): CampaignSettings {
  if (state.party.active) return state.party.settings ?? normalizeCampaignSettings(null);
  const bookmark = Object.values(state.campaigns)
    .sort((a, b) => b.lastPlayed - a.lastPlayed)
    .find(c => c.role === 'player' && c.characterId === state.activeCharacterId);
  return bookmark ? getCampaignSettings(state, bookmark.code) : normalizeCampaignSettings(null);
}

// Whether an entry of `kind` may be used under `settings`.
export function isHomebrewKindAllowed(settings: CampaignSettings, kind: unknown): boolean {
  return (settings.homebrew.kinds as Record<string, boolean>)[kind as string] !== false;
}

// ─── THE PARTY'S HOMEBREW ───

export type MemberHomebrew = { campaign: HomebrewEntry[]; character: HomebrewEntry[] };

// The parsed homebrew nodes of current members other than you. A kicked player's
// node outlives their seat but stops counting the moment the roster drops them;
// with player homebrew off, only the GM's counts.
export function getPartyHomebrewMembers(
  state: AppState,
  settings: CampaignSettings | null,
  ownUid: string | null,
): Record<string, MemberHomebrew> {
  const members: Record<string, MemberHomebrew> = {};
  const isPlayerHomebrewAllowed = settings?.homebrew.allowPlayerHomebrew !== false;
  Object.entries(state.party.homebrew ?? {}).forEach(([uid, node]) => {
    const isGmNode = uid === state.party.gmUid;
    const isMember = isGmNode || !!state.party.players?.[uid];
    if (!isMember || uid === ownUid) return;
    if (!isGmNode && !isPlayerHomebrewAllowed) return;
    try {
      const parsed = asRecord(JSON.parse(String(asRecord(node).json ?? '{}')));
      members[uid] = {
        campaign: Array.isArray(parsed.campaign) ? (parsed.campaign as HomebrewEntry[]) : [],
        character: Array.isArray(parsed.character) ? (parsed.character as HomebrewEntry[]) : [],
      };
    } catch {
      // A malformed node shares nothing.
    }
  });
  return members;
}

// The others' campaign homebrew to keep on the bookmark between sessions: only what
// the campaign's settings let through, since the cache forgets who shared what.
export function getCampaignHomebrewCache(state: AppState, code: string, ownUid: string | null): HomebrewEntry[] {
  const members = getPartyHomebrewMembers(state, getCampaignSettings(state, code), ownUid);
  return Object.values(members).flatMap(member => member.campaign);
}

// The JSON to publish to our own node: what we share with the table and what our
// seated character carries.
export function getHomebrewPublishJson(state: AppState, defaultItemIds: ReadonlySet<string>): string | null {
  if (!state.party.active || !state.party.code) return null;
  const code = state.party.code;
  const seatedId =
    state.party.role === 'player' ? (state.campaigns[code]?.characterId ?? state.activeCharacterId) : null;
  return JSON.stringify({
    campaign: getOwnHomebrewEnabledFor(state, defaultItemIds, { campaignCodes: [code] }),
    character: seatedId ? getOwnHomebrewEnabledFor(state, defaultItemIds, { characterId: seatedId }) : [],
  });
}

// ─── WHAT IS USABLE RIGHT NOW ───
// Depends on whose sheet is on screen and which table we sit at:
//   own character, solo    → enabled for it, or for a campaign it plays in (plus
//                            that campaign's shared homebrew, cached on the bookmark)
//   seated at a campaign   → everything shared to the campaign, by anyone
//   + own character        → + enabled for it
//   + another's sheet      → + what that member enabled for their character
// Kinds the GM turned off are dropped, and with player homebrew off only the GM's
// shared entries count.

// The homebrew entries usable on the sheet on screen; items come back with kind 'item'.
export function getUsableHomebrew(
  state: AppState,
  defaultItemIds: ReadonlySet<string>,
  ownUid: string | null,
): HomebrewEntry[] {
  const byId = new Map<string, HomebrewEntry>();
  const add = (list: readonly HomebrewEntry[] | undefined, settings: CampaignSettings | null = null) =>
    (list ?? []).forEach(entry => {
      if (!entry?.id || byId.has(entry.id)) return;
      if (settings && !isHomebrewKindAllowed(settings, entry.kind)) return;
      byId.set(entry.id, entry);
    });
  const ownCharacterId = isLiveStateOwnCharacter(state) ? state.activeCharacterId : null;

  if (state.party.active && state.party.code) {
    const code = state.party.code;
    const settings = getCampaignSettings(state, code);
    if (state.party.role === 'gm' || settings.homebrew.allowPlayerHomebrew) {
      add(
        getOwnHomebrewEnabledFor(state, defaultItemIds, { characterId: ownCharacterId, campaignCodes: [code] }),
        settings,
      );
    }
    const members = getPartyHomebrewMembers(state, settings, ownUid);
    Object.values(members).forEach(member => add(member.campaign, settings));
    const viewing = state.party.viewingPlayerId;
    if (viewing && members[viewing]) add(members[viewing].character, settings);
  } else if (ownCharacterId) {
    // Homebrew enabled for the character alone is theirs; each campaign's is held to that campaign's rules.
    add(getOwnHomebrewEnabledFor(state, defaultItemIds, { characterId: ownCharacterId }));
    Object.values(state.campaigns)
      .filter(c => c.characterId === ownCharacterId)
      .forEach(c => {
        const settings = getCampaignSettings(state, c.code);
        if (settings.homebrew.allowPlayerHomebrew) {
          add(getOwnHomebrewEnabledFor(state, defaultItemIds, { campaignCodes: [c.code] }), settings);
        }
        add(c.sharedHomebrew as HomebrewEntry[], settings);
      });
  }
  return [...byId.values()];
}
