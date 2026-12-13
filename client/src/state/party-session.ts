// ─── party-session.ts ───
// The live campaign, wired to the store and Firebase: creating, joining, entering
// and leaving, presence, the subscriptions to everything the campaign shares, kicks,
// another member's sheet, and sending your edits to the party. Ported from the root
// party.js and campaigns.js; the decisions themselves live in core/party.ts.
import { getAccountDisplayName } from '@/core/account.ts';
import { commitActiveCharacter, createSoloPartyView, type PartyMember } from '@/core/app-state.ts';
import { CAMPAIGN_NAME_MAX, parseCampaignSettingsNode, type CampaignSettings } from '@/core/campaigns.ts';
import { getCampaignHomebrewCache, getHomebrewPublishJson } from '@/core/homebrew-access.ts';
import {
  applyRemoteEditToOwn,
  buildCampaignMeta,
  buildJoiningMemberUpdate,
  buildMemberSyncUpdate,
  endPartySession,
  forgetCampaign,
  generatePartyCode,
  getCampaignDisplayName,
  getGmIdleWorkingCopy,
  getLegacySelfEntryIds,
  getPresenceSignature,
  getRosterSnapshotEffect,
  loadMemberIntoView,
  noteCampaignMeta,
  noteCampaignRoster,
  PARTY_SYNC_DELAY_MS,
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_SWEEP_MS,
  readCampaignMeta,
  rememberCampaign,
  viewMember,
  viewOwnSheet,
  type CampaignMeta,
} from '@/core/party.ts';
import { readShops } from '@/core/shop.ts';
import { asRecord } from '@/core/untyped.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { getFirebase } from '@/firebase/firebase-app';
import {
  armDisconnectUpdate,
  cancelDisconnectUpdate,
  getServerTimestamp,
  listenToConnection,
  listenToPath,
  listenToServerOffset,
  readPath,
  removePath,
  setPath,
  updatePath,
} from '@/firebase/party-database';

import { addSavedChangeListener, saveAndSync, scheduleSaveAndSync } from './account-sync';
import { getUsableHomebrewItems, useAppStore, withUsableHomebrewItems, type AppStore } from './app-store';
import { switchActiveCharacter } from './character-edits';
import { receivePartyRest, resetPartyRest, setReturnToOwnSheet } from './party-rest-edits';
import { receiveChatMessages, resetTableTalk } from './table-talk';

export type CampaignResult = { error: string | null };

// The listeners on the campaign's nodes, dropped together on leaving.
let partyUnsubscribers: (() => void)[] = [];
// Our own roster node and its presence: only the presence code writes `connected`.
let selfPath: string | null = null;
let connectionUnsubscribe: (() => void) | null = null;
let serverOffsetUnsubscribe: (() => void) | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let presenceSweepTimer: ReturnType<typeof setInterval> | undefined;
let lastPresenceSignature = '';
// Seen ourselves in the roster: a later absence means the GM removed us.
let hasSeenSelfInRoster = false;
let partySyncTimer: ReturnType<typeof setTimeout> | undefined;
let lastPublishedHomebrew: string | null = null;

// Every saved change goes to the party too, after a short pause.
addSavedChangeListener(schedulePartySync);
setReturnToOwnSheet(() => {
  if (getState().party.role === 'player') returnToOwnSheet();
});

function getState(): AppStore {
  return useAppStore.getState();
}

function getErrorText(error: unknown): string {
  return String(asRecord(error).message ?? error);
}

// This account's uid, which is also its roster key; null when signed out.
function getOwnUid(): string | null {
  return getState().auth.user?.uid ?? null;
}

// The name chat and rests speak under: the account's, since chat is between players.
export function getTableName(state: AppStore = getState()): string {
  return getAccountDisplayName(state.auth.user) || state.party.playerName || 'Someone';
}

// Whether a campaign can be reached at all: Firebase started and an account signed in.
export function isPartyAvailable(): boolean {
  return !!getFirebase() && !!getOwnUid();
}

// ─── PRESENCE ───
// Online means the app is open on this campaign now. `onDisconnect` is armed from
// `.info/connected` on every reconnect, since RTDB consumes it; leaving writes
// `connected: false` itself before cancelling it.

function sendHeartbeat(): void {
  const firebase = getFirebase();
  if (!firebase || !selfPath) return;
  updatePath(firebase.db, selfPath, { connected: true, lastSeen: getServerTimestamp() }).catch(() => {
    // A removed seat; the roster listener deals with it.
  });
}

function startPresence(path: string): void {
  const firebase = getFirebase();
  if (!firebase) return;
  endPresence();
  selfPath = path;
  serverOffsetUnsubscribe ??= listenToServerOffset(firebase.db, offset =>
    useAppStore.setState({ serverTimeOffset: offset }),
  );
  connectionUnsubscribe = listenToConnection(firebase.db, isConnected => {
    const self = selfPath;
    if (!isConnected || !self) return;
    // `connected: true` goes only after the handler is armed, or a drop between the two leaves a lit dot.
    armDisconnectUpdate(firebase.db, self, { connected: false, lastSeen: getServerTimestamp() })
      .then(() => {
        if (selfPath === self) sendHeartbeat();
      })
      .catch(() => {
        // Offline again already; the next connect re-arms.
      });
  });
  heartbeatTimer = setInterval(sendHeartbeat, PRESENCE_HEARTBEAT_MS);
}

function endPresence(): void {
  clearInterval(heartbeatTimer);
  heartbeatTimer = undefined;
  connectionUnsubscribe?.();
  connectionUnsubscribe = null;
  const firebase = getFirebase();
  const self = selfPath;
  selfPath = null;
  if (!firebase || !self) return;
  updatePath(firebase.db, self, { connected: false, lastSeen: getServerTimestamp() }).catch(() => {});
  cancelDisconnectUpdate(firebase.db, self).catch(() => {});
}

// A claim lapses with time, which no snapshot announces, so the roster is re-read
// on a timer and redrawn only when someone's dot actually changed.
function startPresenceSweep(): void {
  clearInterval(presenceSweepTimer);
  presenceSweepTimer = setInterval(() => {
    const state = getState();
    const serverNow = Date.now() + state.serverTimeOffset;
    const signature = getPresenceSignature(state.party.players, serverNow);
    if (signature === lastPresenceSignature) return;
    lastPresenceSignature = signature;
    useAppStore.setState({ presenceClock: serverNow });
  }, PRESENCE_SWEEP_MS);
}

// ─── THE SESSION ───

function beginPartySession(code: string, role: 'gm' | 'player', playerId: string, name: string, meta: CampaignMeta) {
  const state = getState();
  let next: AppStore = {
    ...state,
    inventoryGridId: null,
    heldItem: null,
    party: {
      ...createSoloPartyView(),
      active: true,
      code,
      role,
      playerId,
      playerName: name,
      campaignName: meta.name || null,
      gmUid: meta.gmUid,
    },
  };
  // A GM has no character at the table: their own stays untouched in its slot.
  if (role === 'gm') next = { ...next, ...getGmIdleWorkingCopy(next, []) };
  useAppStore.setState(withUsableHomebrewItems(next));
  subscribeToParty(code);
  startPresenceSweep();
}

// What a code points at, or null when nothing is there. Throws when unreachable.
async function fetchCampaignMeta(code: string): Promise<CampaignMeta | null> {
  const firebase = getFirebase();
  if (!firebase) return null;
  return readCampaignMeta(await readPath(firebase.db, `parties/${code}`));
}

function rememberAndSave(patch: Parameters<typeof rememberCampaign>[1]): void {
  useAppStore.setState(state => ({ campaigns: rememberCampaign(state.campaigns, patch) }));
  scheduleSaveAndSync();
}

// Writes a new campaign with us as its GM and takes the chair.
export async function createCampaign(rawName: string): Promise<CampaignResult & { code?: string }> {
  const name = rawName.trim().slice(0, CAMPAIGN_NAME_MAX);
  if (!name) return { error: 'Give the campaign a name — it is what your players will see.' };
  const firebase = getFirebase();
  const uid = getOwnUid();
  if (!firebase || !uid)
    return { error: 'Creating a campaign needs an account, so your table knows who is running it.' };
  if (getState().party.active) leavePartySession();

  const code = generatePartyCode();
  const gmName = getAccountDisplayName(getState().auth.user) || 'Game Master';
  const meta = buildCampaignMeta(name, uid, gmName, Date.now());
  try {
    await updatePath(firebase.db, `parties/${code}`, {
      meta,
      gm: { name: gmName, uid, connected: true, lastSeen: getServerTimestamp() },
    });
  } catch (error) {
    return { error: 'Failed to create the campaign: ' + getErrorText(error) };
  }
  startPresence(`parties/${code}/gm`);
  beginPartySession(code, 'gm', 'gm', gmName, meta);
  rememberAndSave({ code, name, role: 'gm', characterId: null, gmName, memberCount: 0, lastPlayed: Date.now() });
  return { error: null, code };
}

// The GM returning to a campaign they run. An `update`, so the rest of the GM node survives.
async function enterAsGm(code: string, meta: CampaignMeta): Promise<CampaignResult> {
  const firebase = getFirebase();
  const uid = getOwnUid();
  if (!firebase || !uid) return { error: 'Campaigns need an account.' };
  const gmName = getAccountDisplayName(getState().auth.user) || 'Game Master';
  try {
    await updatePath(firebase.db, `parties/${code}/gm`, {
      name: gmName,
      uid,
      connected: true,
      lastSeen: getServerTimestamp(),
    });
  } catch (error) {
    return { error: 'Could not rejoin as Game Master: ' + getErrorText(error) };
  }
  startPresence(`parties/${code}/gm`);
  beginPartySession(code, 'gm', 'gm', gmName, meta);
  return { error: null };
}

// Old per-session entries under our name are swept on joining; a courtesy, so a
// failure never blocks the join.
async function sweepLegacySelfEntries(code: string, name: string): Promise<void> {
  const firebase = getFirebase();
  if (!firebase) return;
  try {
    const players = asRecord(await readPath(firebase.db, `parties/${code}/players`)) as Record<string, PartyMember>;
    await Promise.all(
      getLegacySelfEntryIds(players, name).map(id =>
        removePath(firebase.db, `parties/${code}/players/${id}`).catch(() => {}),
      ),
    );
  } catch {
    // Best effort; a leftover is one Kick away.
  }
}

// A player taking their seat with the active character. An `update`, so a rejoin
// lands on the node they already had.
async function enterAsPlayer(code: string, meta: CampaignMeta): Promise<CampaignResult> {
  const firebase = getFirebase();
  const uid = getOwnUid();
  if (!firebase || !uid) return { error: 'Joining a campaign needs an account, so your group can tell who is who.' };
  const state = getState();
  const name = getAccountDisplayName(state.auth.user) || state.character.name || 'Player';
  try {
    await updatePath(
      firebase.db,
      `parties/${code}/players/${uid}`,
      buildJoiningMemberUpdate(state, DEFAULT_ITEM_CATALOGUE.ids, uid, name, getServerTimestamp()),
    );
  } catch (error) {
    return { error: 'Failed to join the campaign: ' + getErrorText(error) };
  }
  startPresence(`parties/${code}/players/${uid}`);
  hasSeenSelfInRoster = true; // we just wrote it, so a later absence is a removal
  void sweepLegacySelfEntries(code, name);
  beginPartySession(code, 'player', uid, name, meta);
  return { error: null };
}

export type EnterResult = CampaignResult & { isGone?: boolean };

// The one way into a campaign. It asks the party who its GM is, never the bookmark,
// so a GM on a new device still lands in the right chair. A player brings the
// character the bookmark remembers, switched to before the join so the roster
// entry is right the first time. The caller confirms leaving another table first.
export async function enterCampaign(code: string): Promise<EnterResult> {
  const uid = getOwnUid();
  if (!getFirebase() || !uid) return { error: 'Campaigns need an account, so your table knows who is who.' };
  const state = getState();
  if (state.party.active && state.party.code === code) return { error: null };
  if (state.party.active) leavePartySession();

  let meta: CampaignMeta | null;
  try {
    meta = await fetchCampaignMeta(code);
  } catch (error) {
    return { error: 'Failed to connect: ' + getErrorText(error) };
  }
  if (!meta) return { error: null, isGone: true };

  const isGm = !!meta.gmUid && meta.gmUid === uid;
  if (!isGm) {
    const wanted = getState().campaigns[code]?.characterId;
    const current = getState();
    if (wanted && current.characters[wanted] && wanted !== current.activeCharacterId) switchActiveCharacter(wanted);
  }
  const result = isGm ? await enterAsGm(code, meta) : await enterAsPlayer(code, meta);
  if (result.error) return result;
  rememberAndSave({
    code,
    name: meta.name ?? '',
    role: isGm ? 'gm' : 'player',
    characterId: isGm ? null : getState().activeCharacterId,
    gmName: meta.gmName ?? '',
    lastPlayed: Date.now(),
  });
  return { error: null };
}

// Joins by code with the chosen character: bookmarks the seat, then enters.
export async function joinCampaign(rawCode: string, characterId: string): Promise<EnterResult> {
  const code = rawCode.trim().toUpperCase();
  if (code.length !== 6) return { error: 'A campaign code is 6 characters.' };
  if (!characterId || !getState().characters[characterId])
    return { error: 'Pick the character who plays in this campaign.' };
  let meta: CampaignMeta | null;
  try {
    meta = await fetchCampaignMeta(code);
  } catch (error) {
    return { error: 'Failed to connect: ' + getErrorText(error) };
  }
  if (!meta) return { error: 'No campaign with that code. Check it and try again.' };
  // Bookmarked first, so enterCampaign() finds the chosen character where it looks.
  rememberAndSave({
    code,
    name: meta.name ?? '',
    role: meta.gmUid === getOwnUid() ? 'gm' : 'player',
    characterId,
    gmName: meta.gmName ?? '',
    lastPlayed: Date.now(),
  });
  return enterCampaign(code);
}

// Drops a bookmark and saves.
export function forgetCampaignBookmark(code: string): void {
  useAppStore.setState(state => ({ campaigns: forgetCampaign(state.campaigns, code) }));
  scheduleSaveAndSync();
}

// Ends the session, not the membership: unsubscribes, marks us offline and puts
// the solo view back. Giving up the seat is leaveCampaign().
export function leavePartySession(): void {
  const state = getState();
  if (!state.party.active) return;
  partyUnsubscribers.forEach(unsubscribe => unsubscribe());
  partyUnsubscribers = [];
  endPresence();
  clearInterval(presenceSweepTimer);
  clearTimeout(partySyncTimer);
  lastPresenceSignature = '';
  hasSeenSelfInRoster = false;
  lastPublishedHomebrew = null;
  resetTableTalk();
  resetPartyRest();
  const solo = endPartySession(state, []);
  useAppStore.setState(
    withUsableHomebrewItems({ ...getState(), ...solo, shops: {}, inventoryGridId: null, heldItem: null }),
  );
}

// Gives up the seat. A GM's campaign has nobody to run it without them, so theirs is
// deleted. Returns a note when the campaign couldn't be reached (the bookmark goes anyway).
export async function leaveCampaign(code: string): Promise<string | null> {
  const entry = getState().campaigns[code];
  if (!entry) return null;
  const isGm = entry.role === 'gm';
  if (getState().party.active && getState().party.code === code) leavePartySession();
  const firebase = getFirebase();
  const uid = getOwnUid();
  let note: string | null = null;
  if (firebase) {
    try {
      await removePath(firebase.db, isGm ? `parties/${code}` : `parties/${code}/players/${uid}`);
    } catch (error) {
      note = `Could not reach the campaign to leave it cleanly: ${getErrorText(error)}\n\nIt has been taken off your list here.`;
    }
  }
  forgetCampaignBookmark(code);
  return note;
}

// Renames a campaign this account runs.
export async function renameCampaign(code: string, rawName: string): Promise<CampaignResult> {
  const name = rawName.trim().slice(0, CAMPAIGN_NAME_MAX);
  const entry = getState().campaigns[code];
  const firebase = getFirebase();
  if (!name || !entry || entry.role !== 'gm' || !firebase) return { error: null };
  try {
    await updatePath(firebase.db, `parties/${code}/meta`, { name });
  } catch (error) {
    return { error: 'Could not rename the campaign: ' + getErrorText(error) };
  }
  rememberAndSave({ code, name });
  return { error: null };
}

// ─── SUBSCRIPTIONS ───

function subscribeToParty(code: string): void {
  const firebase = getFirebase();
  if (!firebase) return;
  const listen = (path: string, onChange: (value: unknown) => void, lastCount?: number) =>
    partyUnsubscribers.push(listenToPath(firebase.db, `parties/${code}/${path}`, onChange, lastCount));

  listen('meta', value => receiveMeta(code, value));
  listen('players', value => receivePlayers(code, asRecord(value) as Record<string, PartyMember>));
  listen('shops', value => useAppStore.setState({ shops: readShops(value) }));
  listen('chat', value => receiveChatMessages(value), 200);
  listen('homebrew', value => receiveHomebrew(code, asRecord(value)));
  listen('rest', value => receivePartyRest(value));
  listen('settings', value => receiveSettings(code, parseCampaignSettingsNode(value)));
  publishHomebrewToParty();
}

function receiveMeta(code: string, value: unknown): void {
  if (!value) return;
  const meta = asRecord(value);
  useAppStore.setState(state => ({
    party: { ...state.party, campaignName: (meta.name as string) ?? null, gmUid: (meta.gmUid as string) ?? null },
    campaigns: noteCampaignMeta(state.campaigns, code, meta),
  }));
}

// Being dropped from the roster is the kick: there is no separate flag.
function receivePlayers(code: string, players: Record<string, PartyMember>): void {
  const state = getState();
  if (!state.party.active || state.party.code !== code) return;
  const effect = getRosterSnapshotEffect(state.party, players, hasSeenSelfInRoster);
  hasSeenSelfInRoster = effect.hasSeenSelf;
  if (effect.isRemoved) {
    handleRemovedFromParty();
    return;
  }

  let next: AppStore = {
    ...state,
    party: { ...state.party, players },
    campaigns: noteCampaignRoster(state.campaigns, code, players),
  };
  const viewId = state.party.viewingPlayerId;
  if (effect.shouldReloadViewed && viewId) {
    next = { ...next, ...loadMemberIntoView(next, players[viewId], getUsableHomebrewItems(next)) };
  }
  if (effect.shouldApplyOwnEdit && state.party.playerId) {
    // A GM edited our items: take it in, and keep it in our own save too. Saved
    // without a party sync, since echoing it back could undo the GM's next edit.
    next = { ...next, ...applyRemoteEditToOwn(next, players[state.party.playerId]) };
    next = { ...next, ...commitActiveCharacter(next, DEFAULT_ITEM_CATALOGUE.ids) };
  }
  const serverNow = Date.now() + state.serverTimeOffset;
  lastPresenceSignature = getPresenceSignature(players, serverNow);
  useAppStore.setState({ ...next, presenceClock: serverNow });
  if (effect.shouldApplyOwnEdit) void saveAndSync();
}

function receiveHomebrew(code: string, homebrew: Record<string, unknown>): void {
  const state = getState();
  const withNodes: AppStore = { ...state, party: { ...state.party, homebrew } };
  useAppStore.setState(withUsableHomebrewItems(withCampaignHomebrewCached(withNodes, code)));
}

function receiveSettings(code: string, settings: CampaignSettings): void {
  const state = getState();
  const bookmark = state.campaigns[code];
  let next: AppStore = { ...state, party: { ...state.party, settings } };
  if (bookmark) next = { ...next, campaigns: { ...next.campaigns, [code]: { ...bookmark, settings } } };
  useAppStore.setState(withUsableHomebrewItems(withCampaignHomebrewCached(next, code)));
}

// The others' campaign homebrew kept on the bookmark, riding the next save.
function withCampaignHomebrewCached(state: AppStore, code: string): AppStore {
  const bookmark = state.campaigns[code];
  if (!bookmark) return state;
  const sharedHomebrew = getCampaignHomebrewCache(state, code, getOwnUid());
  return { ...state, campaigns: { ...state.campaigns, [code]: { ...bookmark, sharedHomebrew } } };
}

// Removed by the GM: nothing local is lost, so this is a leave with an explanation.
// The bookmark goes too, or it would be an invitation back into the campaign.
function handleRemovedFromParty(): void {
  const state = getState();
  const code = state.party.code as string;
  const selfId = state.party.playerId;
  const name = getCampaignDisplayName(state, code);
  leavePartySession();
  forgetCampaignBookmark(code);
  // A sync in flight when we were removed lands afterwards and recreates the entry.
  const firebase = getFirebase();
  if (firebase && selfId) removePath(firebase.db, `parties/${code}/players/${selfId}`).catch(() => {});
  notifyRemoved(name);
}

let removedListener: ((campaignName: string) => void) | null = null;

// Who to tell when the GM removes us; the screens set this to show the notice and go home.
export function setRemovedFromPartyListener(listener: ((campaignName: string) => void) | null): void {
  removedListener = listener;
}

function notifyRemoved(campaignName: string): void {
  removedListener?.(campaignName);
}

// ─── THE GM'S TOOLS ───

// Removes a player's seat (their character is untouched). Their client sees itself
// gone from the roster and leaves; their shared homebrew node is swept too.
export async function kickPlayer(playerId: string): Promise<string | null> {
  const state = getState();
  const firebase = getFirebase();
  if (!firebase || !state.party.active || state.party.role !== 'gm' || !state.party.code) return null;
  if (state.party.viewingPlayerId === playerId) returnToOwnSheet();
  try {
    await removePath(firebase.db, `parties/${state.party.code}/players/${playerId}`);
    removePath(firebase.db, `parties/${state.party.code}/homebrew/${playerId}`).catch(() => {});
  } catch (error) {
    return 'Could not remove that player: ' + getErrorText(error);
  }
  return null;
}

// Reads a campaign's rules fresh, for the GM's settings screen.
export async function loadCampaignSettings(code: string): Promise<CampaignSettings | string> {
  const firebase = getFirebase();
  if (!firebase) return 'Campaigns need Firebase, which this build lacks.';
  try {
    return parseCampaignSettingsNode(await readPath(firebase.db, `parties/${code}/settings`));
  } catch (error) {
    return 'Could not load the campaign settings: ' + getErrorText(error);
  }
}

// Saves a campaign's rules (one JSON string, since RTDB drops empty and false-only
// maps) and keeps them on the bookmark.
export async function saveCampaignSettings(code: string, settings: CampaignSettings): Promise<CampaignResult> {
  const firebase = getFirebase();
  if (!firebase) return { error: 'Campaigns need Firebase, which this build lacks.' };
  try {
    await setPath(firebase.db, `parties/${code}/settings`, { json: JSON.stringify(settings) });
  } catch (error) {
    return { error: 'Could not save the campaign settings: ' + getErrorText(error) };
  }
  const bookmark = getState().campaigns[code];
  if (bookmark) {
    useAppStore.setState(state => ({ campaigns: { ...state.campaigns, [code]: { ...bookmark, settings } } }));
    scheduleSaveAndSync();
  }
  return { error: null };
}

// ─── WHOSE SHEET IS ON SCREEN ───

// Shows another member's character in place of our own (read-only for a player).
export function viewPartyMember(memberId: string): void {
  const state = getState();
  if (!state.party.active || state.party.viewingPlayerId === memberId) return;
  const next = viewMember(state, memberId, []);
  useAppStore.setState(withUsableHomebrewItems({ ...getState(), ...next, inventoryGridId: null, heldItem: null }));
}

// Back from a member's sheet: a player gets their own character, a GM nobody.
export function returnToOwnSheet(): void {
  const state = getState();
  if (state.party.viewingPlayerId === null) return;
  const next = viewOwnSheet(state, []);
  useAppStore.setState(withUsableHomebrewItems({ ...getState(), ...next, inventoryGridId: null, heldItem: null }));
}

// ─── SENDING OUR EDITS ───

// Queues our edits for the party after a short pause; a no-op away from a table.
export function schedulePartySync(): void {
  if (!getState().party.active) return;
  clearTimeout(partySyncTimer);
  partySyncTimer = setTimeout(syncPartyState, PARTY_SYNC_DELAY_MS);
}

// Writes our homebrew node: what we share with the table and what our seated
// character carries. Skipped when unchanged, since every edit calls it.
function publishHomebrewToParty(): void {
  const firebase = getFirebase();
  const uid = getOwnUid();
  const state = getState();
  if (!firebase || !uid || !state.party.active || !state.party.code) return;
  const json = getHomebrewPublishJson(state, DEFAULT_ITEM_CATALOGUE.ids);
  if (json === null || json === lastPublishedHomebrew) return;
  lastPublishedHomebrew = json;
  setPath(firebase.db, `parties/${state.party.code}/homebrew/${uid}`, { json }).catch(() => {
    lastPublishedHomebrew = null; // tried again on the next sync
  });
}

// The working copy to the roster entry it belongs to: a player's own (never while
// looking at someone else's), or the player a GM is editing.
function syncPartyState(): void {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !state.party.active || !state.party.code || !state.party.playerId) return;
  publishHomebrewToParty();
  const targetId =
    state.party.role === 'gm'
      ? state.party.viewingPlayerId
      : state.party.viewingPlayerId === null
        ? state.party.playerId
        : null;
  if (!targetId) return;
  updatePath(
    firebase.db,
    `parties/${state.party.code}/players/${targetId}`,
    buildMemberSyncUpdate(state, DEFAULT_ITEM_CATALOGUE.ids, state.party.playerId),
  ).catch(error => console.warn('Could not send your changes to the party:', error));
}

// ─── SIGNING OUT ───

// Signing out leaves the session: staying would keep writing to a roster this
// device no longer has an identity for.
useAppStore.subscribe((state, previous) => {
  if (previous.auth.user && !state.auth.user && state.party.active) leavePartySession();
});
