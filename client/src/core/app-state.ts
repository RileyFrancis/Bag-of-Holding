// ─── app-state.ts ───
// The app's state, shaped like the root `state`, and the pure moves between the
// saved roster and the working copy on screen. Ported from the root characters.js,
// persistence.js and homebrew-share.js; the store (src/state/) wraps these.
//
// The working copy (`character`, `instances`, `equipped`, `equipLayout`, `db`) is
// one roster slot being edited. commitActiveCharacter() writes it back and
// loadActiveCharacterIntoLive() reads it out; nothing else crosses between them.
import { normalizeCampaigns, type CampaignBookmark, type CampaignSettings } from './campaigns.ts';
import { createBlankCharacterMeta, type CharacterMeta } from './character.ts';
import { createBlankHomebrew, normalizeHomebrew, type Homebrew, type HomebrewEntry } from './homebrew.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import {
  buildSavePayload,
  createCharacterSlot,
  normalizeSavePayload,
  type CharacterSlot,
  type SavePayload,
} from './save-payload.ts';
import { asRecord } from './untyped.ts';

export type AppMode = 'idle' | 'placing' | 'dragging';

// One roster entry under `parties/<code>/players/<uid>`, as another client wrote it:
// every field may be missing, and the character is in whatever shape that client saves.
export type PartyMember = {
  uid?: string;
  name?: string;
  connected?: boolean;
  lastSeen?: number;
  characterId?: string | null;
  character?: unknown;
  instances?: unknown;
  customDb?: unknown;
  equipped?: unknown;
  _writtenBy?: string;
};

// Whose sheet is on screen, and the live campaign around it (Firebase read-through
// caches; nothing here is saved).
export type PartyView = {
  active: boolean;
  role: 'gm' | 'player' | null;
  // Which member's sheet is on screen: null is your own (a GM's null is nobody).
  viewingPlayerId: string | null;
  code: string | null;
  // The account uid, or 'gm' for the Game Master's seat.
  playerId: string | null;
  playerName: string | null;
  campaignName: string | null;
  players: Record<string, PartyMember>;
  // From `meta`: whose homebrew node counts as the GM's.
  gmUid: string | null;
  // `parties/<code>/homebrew`: each member's shared homebrew, one JSON string each.
  homebrew: Record<string, unknown>;
  settings: CampaignSettings | null;
};

export type AppState = {
  // Saved: the account's roster and account-level stores.
  characters: Record<string, CharacterSlot>;
  activeCharacterId: string | null;
  campaigns: Record<string, CampaignBookmark>;
  homebrew: Homebrew;

  // The working copy. `db` holds only this character's custom and homebrew templates;
  // built-in items are read from the catalogue, never copied in.
  character: CharacterMeta;
  instances: Record<string, ItemInstance>;
  equipped: Record<string, string | null>;
  equipLayout: unknown[];
  db: Record<string, ItemTemplate>;

  party: PartyView;
  mode: AppMode;
};

// ─── BLANKS ───

// The party view with no campaign open.
export function createSoloPartyView(): PartyView {
  return {
    active: false,
    role: null,
    viewingPlayerId: null,
    code: null,
    playerId: null,
    playerName: null,
    campaignName: null,
    players: {},
    gmUid: null,
    homebrew: {},
    settings: null,
  };
}

// The state before any save is read: an empty roster and a blank working copy.
export function createInitialAppState(): AppState {
  return {
    characters: {},
    activeCharacterId: null,
    campaigns: {},
    homebrew: createBlankHomebrew(),
    // Never saved: activeCharacterId is null until ensureCharacter() gives it a slot.
    character: createBlankCharacterMeta(),
    instances: {},
    equipped: {},
    equipLayout: [],
    db: {},
    party: createSoloPartyView(),
    mode: 'idle',
  };
}

// ─── THE BRIDGE: WORKING COPY ⇄ SLOT ───

// True only when the working copy is this account's own active character: not a
// GM's seat and not another member's sheet. Otherwise its slot must be left alone.
export function isLiveStateOwnCharacter(state: AppState): boolean {
  if (!state.activeCharacterId || !state.characters[state.activeCharacterId]) return false;
  if (state.party.active && state.party.viewingPlayerId !== null) return false;
  if (state.party.active && state.party.role === 'gm') return false;
  return true;
}

// Whether the sheet on screen is another member's, which a player may look at but
// not edit. A GM edits whoever they are viewing.
export function isSheetReadOnly(state: AppState): boolean {
  if (!state.party.active || state.party.role === 'gm') return false;
  return state.party.viewingPlayerId !== null;
}

// Whether any placed or carried instance uses this template.
function isTemplateInUse(instances: Record<string, ItemInstance>, templateId: string): boolean {
  return Object.values(instances ?? {}).some(instance => instance?.templateId === templateId);
}

// The templates a slot saves: none that shadow a built-in item, and no homebrew
// template that nothing uses any more (it comes back while its entry is usable).
export function getCustomItemTemplates(
  db: Record<string, ItemTemplate>,
  instances: Record<string, ItemInstance>,
  defaultItemIds: ReadonlySet<string>,
): Record<string, ItemTemplate> {
  return Object.fromEntries(
    Object.entries(db).filter(
      ([id, template]) => !defaultItemIds.has(id) && (!asRecord(template)._homebrew || isTemplateInUse(instances, id)),
    ),
  );
}

// Writes the working copy back to its slot; returns the state unchanged unless it's your own character.
export function commitActiveCharacter(state: AppState, defaultItemIds: ReadonlySet<string>): AppState {
  if (!isLiveStateOwnCharacter(state)) return state;
  const id = state.activeCharacterId as string;
  const slot: CharacterSlot = {
    character: { ...state.character, id },
    instances: state.instances,
    equipped: state.equipped,
    equipLayout: state.equipLayout,
    db: getCustomItemTemplates(state.db, state.instances, defaultItemIds),
  };
  return { ...state, characters: { ...state.characters, [id]: slot } };
}

// The working copy's templates with the usable homebrew items laid over: a homebrew
// template nothing uses and nobody enables is dropped, and a hand-made one is never replaced.
export function syncHomebrewItems(
  db: Record<string, ItemTemplate>,
  instances: Record<string, ItemInstance>,
  usableHomebrewItems: readonly HomebrewEntry[],
): Record<string, ItemTemplate> {
  const next = { ...db };
  const usableIds = new Set(usableHomebrewItems.map(entry => entry.id));
  Object.values(next).forEach(template => {
    const isStale =
      asRecord(template)._homebrew && !usableIds.has(template.id) && !isTemplateInUse(instances, template.id);
    if (isStale) delete next[template.id];
  });
  usableHomebrewItems.forEach(entry => {
    const current = next[entry.id];
    if (current && !asRecord(current)._homebrew) return;
    const { kind: _kind, ...template } = entry;
    next[entry.id] = { ...template, _homebrew: true } as unknown as ItemTemplate;
  });
  return next;
}

// Copies the active slot into the working copy. `usableHomebrewItems` are the homebrew
// items enabled for this character or its table.
export function loadActiveCharacterIntoLive(
  state: AppState,
  usableHomebrewItems: readonly HomebrewEntry[] = [],
): AppState {
  const slot = state.activeCharacterId ? state.characters[state.activeCharacterId] : undefined;
  if (!slot) return state;
  const instances = slot.instances ? { ...slot.instances } : {};
  return {
    ...state,
    character: { ...slot.character },
    instances,
    equipped: slot.equipped ? { ...slot.equipped } : {},
    // A malformed save can hold a non-array here, which the root app throws on.
    equipLayout: Array.isArray(slot.equipLayout) ? [...slot.equipLayout] : [],
    db: syncHomebrewItems({ ...(slot.db ?? {}) }, instances, usableHomebrewItems),
  };
}

// ─── THE ROSTER ───

// Makes sure the roster is never empty and the active id names a slot, loading
// that slot into the working copy whenever the active character changes.
export function ensureCharacter(state: AppState, usableHomebrewItems: readonly HomebrewEntry[] = []): AppState {
  if (state.activeCharacterId && state.characters[state.activeCharacterId]) return state;
  const first = Object.values(state.characters)[0];
  if (first) {
    return loadActiveCharacterIntoLive({ ...state, activeCharacterId: first.character.id }, usableHomebrewItems);
  }
  const slot = createCharacterSlot(createBlankCharacterMeta());
  const id = slot.character.id;
  return loadActiveCharacterIntoLive(
    { ...state, characters: { ...state.characters, [id]: slot }, activeCharacterId: id },
    usableHomebrewItems,
  );
}

// Makes another roster character the live one, committing the current one first.
export function activateCharacter(
  state: AppState,
  id: string,
  defaultItemIds: ReadonlySet<string>,
  usableHomebrewItems: readonly HomebrewEntry[] = [],
): AppState {
  if (!state.characters[id] || state.activeCharacterId === id) return state;
  const committed = commitActiveCharacter(state, defaultItemIds);
  return loadActiveCharacterIntoLive({ ...committed, activeCharacterId: id }, usableHomebrewItems);
}

// ─── THE SAVE ───

// Replaces the roster and account stores with a save (any version) and loads its
// active character. The party view and mode are left as they were.
export function applySavePayload(
  state: AppState,
  data: unknown,
  usableHomebrewItems: readonly HomebrewEntry[] = [],
): AppState {
  if (!data) return state;
  const { characters, activeCharacterId } = normalizeSavePayload(data);
  const fields = asRecord(data);
  const next: AppState = {
    ...state,
    characters,
    activeCharacterId,
    campaigns: normalizeCampaigns(fields.campaigns),
    homebrew: normalizeHomebrew(fields.homebrew),
  };
  return loadActiveCharacterIntoLive(ensureCharacter(next, usableHomebrewItems), usableHomebrewItems);
}

// The account save, with the working copy committed into it when it's your own character.
export function getSavePayload(state: AppState, defaultItemIds: ReadonlySet<string>): SavePayload {
  const committed = commitActiveCharacter(state, defaultItemIds);
  return buildSavePayload({
    activeCharacterId: committed.activeCharacterId,
    characters: committed.characters,
    campaigns: committed.campaigns,
    homebrew: committed.homebrew,
  });
}
