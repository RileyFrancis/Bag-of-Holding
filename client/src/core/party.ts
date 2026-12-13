// ─── party.ts ───
// The live campaign, ported from the root party.js and campaigns.js: presence, the
// roster, entering and leaving, and showing another member's sheet. A campaign is
// two halves, neither a copy of the other:
//
//   parties/<code>/            in Firebase: the campaign, shared and authoritative.
//     meta      { name, gmUid, gmName, createdAt }
//     gm        { name, uid, connected, lastSeen }
//     players   { [uid]: { name, uid, characterId, connected, lastSeen, character,
//                          instances, customDb, equipped, _writtenBy } }
//   campaigns[code]            in the save: this account's bookmark (campaigns.ts).
//
// A roster entry is keyed by the account uid, so a rejoin lands on the same node.
import {
  createSoloPartyView,
  getCustomItemTemplates,
  loadActiveCharacterIntoLive,
  syncHomebrewItems,
  type AppState,
  type PartyMember,
  type PartyView,
} from './app-state.ts';
import { CAMPAIGN_NAME_MAX, normalizeCampaign, type CampaignBookmark } from './campaigns.ts';
import { normalizeCharacterMeta } from './character.ts';
import type { HomebrewEntry } from './homebrew.ts';
import type { TemplateMap } from './inventory-grid.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import { getCurrentTemplateId, migrateInstanceTemplateIds } from './legacy-item-ids.ts';
import { describeCharacterClasses } from './roster.ts';
import { getRotatedShape, getShapeWeight } from './shapes.ts';
import { getItemUnitWeight, isStackable } from './stacking.ts';
import { asRecord } from './untyped.ts';

export const PRESENCE_HEARTBEAT_MS = 40000; // how often a live client re-states itself
export const PRESENCE_STALE_MS = 105000; // ~2.5 missed beats before a claim lapses
export const PRESENCE_SWEEP_MS = 15000; // how often the roster re-checks the clock
export const PARTY_SYNC_DELAY_MS = 400; // quiet after an edit before it goes to the party
export const PARTY_CODE_LENGTH = 6;
const PARTY_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I to misread
const DAY_MS = 86400000;

export type CampaignMeta = { name: string; gmUid: string | null; gmName: string; createdAt: number };

// ─── CODES AND META ───

// A fresh campaign code.
export function generatePartyCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < PARTY_CODE_LENGTH; i++) code += PARTY_CODE_CHARS[Math.floor(random() * PARTY_CODE_CHARS.length)];
  return code;
}

// A typed code, cleaned up: upper case, no spaces.
export function normalizePartyCode(text: string): string {
  return text.trim().toUpperCase();
}

// A new campaign's `meta`: its name, who runs it, and when it was made.
export function buildCampaignMeta(name: string, uid: string | null, gmName: string, now: number): CampaignMeta {
  return { name, gmUid: uid ?? null, gmName: gmName || 'Game Master', createdAt: now };
}

// What a party node says about itself, or null when there is no campaign there. A
// party with no `meta` is described from what it does have.
export function readCampaignMeta(party: unknown): CampaignMeta | null {
  if (party === null || party === undefined) return null;
  const fields = asRecord(party);
  if (fields.meta) {
    const meta = asRecord(fields.meta);
    return {
      name: (meta.name as string) ?? '',
      gmUid: (meta.gmUid as string | null) ?? null,
      gmName: (meta.gmName as string) ?? '',
      createdAt: Number(meta.createdAt) || 0,
    };
  }
  const gm = asRecord(fields.gm);
  return { name: '', gmUid: (gm.uid as string) ?? null, gmName: (gm.name as string) ?? 'Game Master', createdAt: 0 };
}

// ─── PRESENCE ───
// Online means the app is open on this campaign now: `connected` is the last claim
// and `lastSeen` (server time) when, so a claim with no heartbeat behind it lapses.

// Whether a roster entry is live; an entry with no `lastSeen` reads as offline.
export function isPlayerOnline(member: PartyMember | null | undefined, serverNow: number): boolean {
  if (!member || !member.connected) return false;
  const seen = Number(member.lastSeen);
  if (!Number.isFinite(seen)) return false;
  return serverNow - seen < PRESENCE_STALE_MS;
}

// The roster's online answer as one string, so a sweep redraws only on a change.
export function getPresenceSignature(players: Record<string, PartyMember>, serverNow: number): string {
  return Object.entries(players ?? {})
    .map(([id, member]) => id + ':' + (isPlayerOnline(member, serverNow) ? '1' : '0'))
    .sort()
    .join(',');
}

// ─── THE ROSTER ENTRY ───

// Instances as a roster entry carries them: every field present, null for none.
export function getSerializableInstances(instances: Record<string, ItemInstance>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(instances).map(([id, inst]) => [
      id,
      {
        id: inst.id,
        templateId: inst.templateId,
        rotation: inst.rotation,
        row: inst.row,
        col: inst.col,
        stackCount: inst.stackCount,
        containerId: inst.containerId ?? null,
        grantedBy: inst.grantedBy ?? null,
      },
    ]),
  );
}

// The working copy as it goes to a roster entry, stamped with who wrote it.
export function buildMemberSyncUpdate(
  state: Pick<AppState, 'character' | 'instances' | 'db' | 'equipped'>,
  defaultItemIds: ReadonlySet<string>,
  writtenBy: string,
): Record<string, unknown> {
  return {
    character: state.character,
    instances: getSerializableInstances(state.instances),
    customDb: getCustomItemTemplates(state.db, state.instances, defaultItemIds),
    equipped: state.equipped,
    _writtenBy: writtenBy,
  };
}

// A player's whole entry on taking their seat. An `update`, so a rejoin keeps the
// node it had. `lastSeen` is the server's timestamp placeholder.
export function buildJoiningMemberUpdate(
  state: Pick<AppState, 'character' | 'instances' | 'db' | 'equipped'>,
  defaultItemIds: ReadonlySet<string>,
  uid: string,
  name: string,
  lastSeen: unknown,
): Record<string, unknown> {
  return {
    uid,
    name,
    connected: true,
    lastSeen,
    characterId: state.character.id ?? null,
    ...buildMemberSyncUpdate(state, defaultItemIds, uid),
  };
}

// Whether a roster key is a legacy per-session entry (`p_…`, identified only by name).
export function isLegacyPlayerKey(id: string): boolean {
  return id.startsWith('p_');
}

// The legacy entries a player rejoining under `name` leaves behind.
export function getLegacySelfEntryIds(players: Record<string, PartyMember>, name: string): string[] {
  return Object.entries(players ?? {})
    .filter(([id, member]) => isLegacyPlayerKey(id) && member && member.name === name)
    .map(([id]) => id);
}

// ─── WATCHING THE ROSTER ───

export type RosterSnapshotEffect = {
  hasSeenSelf: boolean;
  // You were in the roster and now aren't: the GM removed you.
  isRemoved: boolean;
  // The member on screen changed under you (not an echo of your own write).
  shouldReloadViewed: boolean;
  // Your own entry was edited by someone else (a GM) while your sheet is on screen.
  shouldApplyOwnEdit: boolean;
};

// What a roster snapshot means for this client. Being dropped from the roster is
// the kick message; there is no separate flag to write or clean up.
export function getRosterSnapshotEffect(
  party: PartyView,
  players: Record<string, PartyMember>,
  hasSeenSelf: boolean,
): RosterSnapshotEffect {
  const effect: RosterSnapshotEffect = {
    hasSeenSelf,
    isRemoved: false,
    shouldReloadViewed: false,
    shouldApplyOwnEdit: false,
  };
  if (party.role === 'player' && party.playerId) {
    if (players[party.playerId]) effect.hasSeenSelf = true;
    else if (hasSeenSelf) return { ...effect, isRemoved: true };
  }
  const viewId = party.viewingPlayerId;
  if (viewId && players[viewId] && players[viewId]._writtenBy !== party.playerId) effect.shouldReloadViewed = true;
  if (party.role === 'player' && party.viewingPlayerId === null && party.playerId) {
    const own = players[party.playerId];
    if (own && own._writtenBy && own._writtenBy !== party.playerId) effect.shouldApplyOwnEdit = true;
  }
  return effect;
}

// ─── ANOTHER MEMBER'S SHEET ───

function readInstances(raw: unknown): Record<string, ItemInstance> {
  return (migrateInstanceTemplateIds(asRecord(raw) as Record<string, ItemInstance>) ?? {}) as Record<
    string,
    ItemInstance
  >;
}

// The working copy showing a roster entry. Their character is read through the
// save normalizer, since another client may send an older shape and RTDB drops
// empty fields; their item ids may predate the slug ids. A roster entry carries
// no equip layout, so the viewer's own frames their equipment.
export function loadMemberIntoView(
  state: AppState,
  member: PartyMember,
  usableHomebrewItems: readonly HomebrewEntry[],
): AppState {
  const character = member.character
    ? normalizeCharacterMeta(member.character, (asRecord(member.character).id as string) ?? null)
    : state.character;
  const instances = member.instances ? readInstances(member.instances) : {};
  const db = { ...(asRecord(member.customDb) as Record<string, ItemTemplate>) };
  return {
    ...state,
    character,
    instances,
    equipped: member.equipped ? { ...(asRecord(member.equipped) as Record<string, string | null>) } : {},
    db: syncHomebrewItems(db, instances, usableHomebrewItems),
  };
}

// The working copy with a GM's edit to your own entry taken in: items, equipment
// and any custom template they added.
export function applyRemoteEditToOwn(state: AppState, member: PartyMember): AppState {
  return {
    ...state,
    instances: member.instances !== undefined ? readInstances(member.instances) : state.instances,
    equipped:
      member.equipped !== undefined
        ? { ...(asRecord(member.equipped) as Record<string, string | null>) }
        : state.equipped,
    db: member.customDb ? { ...state.db, ...(asRecord(member.customDb) as Record<string, ItemTemplate>) } : state.db,
  };
}

// The working copy a GM holds with nobody picked: a nameless placeholder that
// commitActiveCharacter() refuses to write anywhere.
export function getGmIdleWorkingCopy(state: AppState, usableHomebrewItems: readonly HomebrewEntry[]): AppState {
  return {
    ...state,
    character: normalizeCharacterMeta({ name: 'Game Master', classLevels: [] }, null),
    instances: {},
    equipped: {},
    db: syncHomebrewItems({}, {}, usableHomebrewItems),
  };
}

// Puts a member's sheet on screen.
export function viewMember(state: AppState, memberId: string, usableHomebrewItems: readonly HomebrewEntry[]): AppState {
  if (state.party.viewingPlayerId === memberId) return state;
  const viewing: AppState = { ...state, party: { ...state.party, viewingPlayerId: memberId } };
  const member = state.party.players[memberId];
  return member ? loadMemberIntoView(viewing, member, usableHomebrewItems) : viewing;
}

// Back from a member's sheet: a player gets their own character, a GM nobody.
export function viewOwnSheet(state: AppState, usableHomebrewItems: readonly HomebrewEntry[]): AppState {
  if (state.party.viewingPlayerId === null) return state;
  const back: AppState = { ...state, party: { ...state.party, viewingPlayerId: null } };
  if (state.party.role === 'player') return loadActiveCharacterIntoLive(back, usableHomebrewItems);
  return getGmIdleWorkingCopy(back, usableHomebrewItems);
}

// Ends the session (not the membership): the solo party view, and for a GM their
// own active character back in the working copy.
export function endPartySession(state: AppState, usableHomebrewItems: readonly HomebrewEntry[]): AppState {
  if (!state.party.active) return state;
  const wasViewing = state.party.viewingPlayerId !== null;
  const wasGm = state.party.role === 'gm';
  const solo: AppState = { ...state, party: createSoloPartyView() };
  return wasViewing || wasGm ? loadActiveCharacterIntoLive(solo, usableHomebrewItems) : solo;
}

// ─── THE ROSTER, AS SHOWN ───

// Carried weight of a roster entry, read against the built-in items and their custom ones.
export function getMemberCarriedWeight(member: PartyMember, builtInTemplates: TemplateMap): number {
  const templates: TemplateMap = { ...builtInTemplates, ...(asRecord(member.customDb) as TemplateMap) };
  return Object.values(asRecord(member.instances)).reduce((sum: number, raw) => {
    const inst = asRecord(raw);
    const template = templates[getCurrentTemplateId(String(inst.templateId))];
    if (!template) return sum;
    return (
      sum +
      (isStackable(template)
        ? getItemUnitWeight(template) * (inst.stackCount as number)
        : getShapeWeight(getRotatedShape(template.shape, inst.rotation as number)))
    );
  }, 0);
}

// "Level 7 · Tiefling · Warlock 5 / Bard 2", skipping whatever is missing.
export function describePartyCharacter(character: unknown): string {
  if (!character) return '';
  const fields = asRecord(character);
  const parts: string[] = [];
  if (fields.level) parts.push('Level ' + fields.level);
  if (fields.race) parts.push(String(fields.race));
  const classes = describeCharacterClasses(character);
  if (classes) parts.push(classes);
  return parts.join(' · ');
}

// "Ada · 42.5 lb · Enc.": a roster entry's character and load, or '' with no character.
export function describeMemberLoad(member: PartyMember, builtInTemplates: TemplateMap): string {
  if (!member.character) return '';
  const fields = asRecord(member.character);
  const carried = getMemberCarriedWeight(member, builtInTemplates);
  const threshold = Number(fields.strength) * 15;
  const status = carried > threshold * 2 ? ' · Heavily Enc.' : carried > threshold ? ' · Enc.' : '';
  return `${fields.name} · ${Math.round(carried * 10) / 10} lb${status}`;
}

// The name a member's sheet goes by: the character's, else the seat's.
export function getMemberSheetName(member: PartyMember | undefined): string {
  return (asRecord(member?.character).name as string) || member?.name || 'Player';
}

// "Editing Ada's character sheet" / "Viewing Ada's inventory (read-only)", or null
// with nobody else's sheet on screen.
export function getViewingBannerText(party: PartyView, viewLabel: string): string | null {
  if (!party.active || party.viewingPlayerId === null) return null;
  const name = getMemberSheetName(party.players[party.viewingPlayerId]);
  return party.role === 'gm' ? `Editing ${name}'s ${viewLabel}` : `Viewing ${name}'s ${viewLabel} (read-only)`;
}

// ─── BOOKMARKS ───

// The bookmarks, most recently played first: a table left behind sinks on its own.
export function getCampaignList(campaigns: Record<string, CampaignBookmark>): CampaignBookmark[] {
  return Object.values(campaigns).sort((a, b) => b.lastPlayed - a.lastPlayed);
}

// What to call a campaign in a sentence; the code stands in for a missing name.
export function getCampaignDisplayName(state: Pick<AppState, 'campaigns' | 'party'>, code: string): string {
  const bookmark = state.campaigns[code];
  if (bookmark && bookmark.name) return bookmark.name;
  if (state.party.code === code && state.party.campaignName) return state.party.campaignName;
  return 'campaign ' + code;
}

// The bookmarks with one added or patched; the code is upper-cased.
export function rememberCampaign(
  campaigns: Record<string, CampaignBookmark>,
  patch: Partial<CampaignBookmark> & { code: string },
): Record<string, CampaignBookmark> {
  const code = String(patch.code ?? '').toUpperCase();
  if (!code) return campaigns;
  return { ...campaigns, [code]: normalizeCampaign({ ...campaigns[code], ...patch, code }, code) };
}

// The bookmarks without one.
export function forgetCampaign(
  campaigns: Record<string, CampaignBookmark>,
  code: string,
): Record<string, CampaignBookmark> {
  if (!campaigns[code]) return campaigns;
  const next = { ...campaigns };
  delete next[code];
  return next;
}

// The bookmarks with a campaign's name and GM refreshed from its `meta`. A cached
// label, so it rides the next save rather than causing one.
export function noteCampaignMeta(
  campaigns: Record<string, CampaignBookmark>,
  code: string,
  meta: unknown,
): Record<string, CampaignBookmark> {
  const entry = campaigns[code];
  if (!entry || !meta) return campaigns;
  const fields = asRecord(meta);
  return {
    ...campaigns,
    [code]: {
      ...entry,
      name: String(fields.name ?? entry.name).slice(0, CAMPAIGN_NAME_MAX),
      gmName: String(fields.gmName ?? entry.gmName),
    },
  };
}

// The bookmarks with a campaign's head count refreshed from its roster.
export function noteCampaignRoster(
  campaigns: Record<string, CampaignBookmark>,
  code: string,
  players: Record<string, PartyMember>,
): Record<string, CampaignBookmark> {
  const entry = campaigns[code];
  if (!entry) return campaigns;
  const memberCount = Object.keys(players ?? {}).length;
  return entry.memberCount === memberCount ? campaigns : { ...campaigns, [code]: { ...entry, memberCount } };
}

// A seated player switching characters changes which one sits in that seat.
export function noteActiveCharacterForCampaign(state: AppState): Record<string, CampaignBookmark> {
  const { active, code, role } = state.party;
  if (!active || role !== 'player' || !code || !state.campaigns[code]) return state.campaigns;
  return { ...state.campaigns, [code]: { ...state.campaigns[code], characterId: state.activeCharacterId } };
}

// "today", "3 days ago": coarse on purpose, since the list is already in order.
export function describeLastPlayed(ms: number, now: number): string {
  const days = Math.floor((now - ms) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 30) return days + ' days ago';
  if (days < 365) return Math.round(days / 30) + ' months ago';
  return 'over a year ago';
}

// A campaign card's footer: "3 players · yesterday".
export function getCampaignCardFooter(bookmark: CampaignBookmark, now: number): string {
  const count = bookmark.memberCount;
  return (
    count +
    ' player' +
    (count === 1 ? '' : 's') +
    (bookmark.lastPlayed ? ' · ' + describeLastPlayed(bookmark.lastPlayed, now) : '')
  );
}

// The warning before leaving a campaign; a GM's leaving deletes it for everyone.
export function getLeaveCampaignMessage(displayName: string, isGm: boolean): string {
  return isGm
    ? `Delete ${displayName}?\n\nIt is deleted for everyone: the roster, the shops and the code all go, and ` +
        'the players in it are dropped. Their own characters and inventories are untouched. This cannot be undone.'
    : `Leave ${displayName}?\n\nYou give up your seat at this table. Your character and everything in your ` +
        'inventory stay yours — rejoining just needs the code again.';
}
