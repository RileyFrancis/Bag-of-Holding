// ─── save-payload.ts ───
// The account save: its shape, reading any version of it, and the cloud record
// that carries it. Ported from the root characters.js, persistence.js and
// cloud-save.js. The localStorage copy and the cloud copy are the same payload.
//
//   v1  one character at the top level ({ character, instances, … })
//   v2+ a roster: { activeCharacterId, characters: { [id]: slot } }
//   v3  adds `campaigns`, v4 adds `homebrew`; both read back as empty defaults.
import { normalizeCampaigns, type CampaignBookmark } from './campaigns.ts';
import { normalizeCharacterMeta, type CharacterMeta } from './character.ts';
import { normalizeHomebrew, type Homebrew } from './homebrew.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import { migrateInstanceTemplateIds } from './legacy-item-ids.ts';
import { asRecord } from './untyped.ts';

export const SAVE_VERSION = 4;

// One roster character: its meta and everything it owns.
export type CharacterSlot = {
  character: CharacterMeta;
  instances: Record<string, ItemInstance>;
  equipped: Record<string, string | null>;
  equipLayout: unknown[];
  // This character's custom item templates.
  db: Record<string, ItemTemplate>;
};

export type SavePayload = {
  version: number;
  activeCharacterId: string | null;
  characters: Record<string, CharacterSlot>;
  campaigns: Record<string, CampaignBookmark>;
  homebrew: Homebrew;
};

// `users/<uid>/save` in Firebase. The payload is one JSON string, not a tree:
// RTDB drops nulls and empty objects, so a tree write would lose deletions.
export type CloudSaveRecord = {
  json: string;
  updatedAt: number;
  // The writing client's id, so a client can ignore the echo of its own write.
  updatedBy: string;
};

// ─── READING ───

// A roster slot from a meta and the rest of a saved slot; saved instances get current template ids.
export function createCharacterSlot(meta: unknown, rest: unknown = {}): CharacterSlot {
  const fields = asRecord(rest);
  return {
    character: normalizeCharacterMeta(meta),
    instances: (migrateInstanceTemplateIds(fields.instances as Record<string, ItemInstance>) ?? {}) as Record<
      string,
      ItemInstance
    >,
    equipped: (fields.equipped ?? {}) as CharacterSlot['equipped'],
    equipLayout: (fields.equipLayout ?? []) as unknown[],
    db: (fields.db ?? {}) as CharacterSlot['db'],
  };
}

// Reads the roster out of any save version. A v1 save is folded into a one-character
// roster; an active id that names nobody falls back to the first character.
export function normalizeSavePayload(data: unknown): {
  characters: Record<string, CharacterSlot>;
  activeCharacterId: string | null;
} {
  const fields = asRecord(data);
  const characters: Record<string, CharacterSlot> = {};
  let activeId: string | null = null;

  if (data && fields.characters && typeof fields.characters === 'object') {
    Object.entries(fields.characters).forEach(([id, raw]) => {
      const slot = createCharacterSlot(normalizeCharacterMeta(asRecord(raw).character, id), raw ?? {});
      characters[slot.character.id] = slot;
    });
    activeId = (fields.activeCharacterId as string | null | undefined) ?? null;
  } else if (data && (fields.character || fields.instances)) {
    const slot = createCharacterSlot(normalizeCharacterMeta(fields.character), data);
    characters[slot.character.id] = slot;
    activeId = slot.character.id;
  }

  if (!activeId || !characters[activeId]) activeId = Object.keys(characters)[0] ?? null;
  return { characters, activeCharacterId: activeId };
}

// Every part of a save, normalized. Doesn't ensure a non-empty roster; the caller does.
export function readSavePayload(data: unknown): SavePayload {
  const { characters, activeCharacterId } = normalizeSavePayload(data);
  const fields = asRecord(data);
  return {
    version: SAVE_VERSION,
    activeCharacterId,
    characters,
    campaigns: normalizeCampaigns(fields.campaigns),
    homebrew: normalizeHomebrew(fields.homebrew),
  };
}

// One line about a whole save, any version, for the cloud conflict modal.
export function describeSavePayload(data: unknown): string {
  const { characters, activeCharacterId } = normalizeSavePayload(data);
  const slots = Object.values(characters);
  if (!slots.length) return 'Empty save';
  const active = (activeCharacterId && characters[activeCharacterId]) || slots[0];
  const itemCount = Object.keys(active.instances ?? {}).length;
  const others = slots.length - 1;
  return (
    `${active.character.name} — ${itemCount} item${itemCount === 1 ? '' : 's'}` +
    (others > 0 ? `\n+ ${others} other character${others === 1 ? '' : 's'}` : '')
  );
}

// ─── WRITING ───

// The account save, from the roster and the account-level stores.
export function buildSavePayload(parts: Omit<SavePayload, 'version'>): SavePayload {
  return {
    version: SAVE_VERSION,
    activeCharacterId: parts.activeCharacterId,
    characters: parts.characters,
    campaigns: parts.campaigns,
    homebrew: parts.homebrew,
  };
}

// ─── CLOUD RECORD ───

// The cloud record for a payload, as written to `users/<uid>/save`.
export function createCloudSaveRecord(payload: SavePayload, clientId: string, now = Date.now()): CloudSaveRecord {
  return { json: JSON.stringify(payload), updatedAt: now, updatedBy: clientId };
}

// The payload a cloud record carries. `isReadable: false` means its JSON won't
// parse: a save this version can't read, so it must never be overwritten blindly.
export function parseCloudSaveRecord(record: unknown): { isReadable: true; payload: unknown } | { isReadable: false } {
  try {
    return { isReadable: true, payload: JSON.parse(String(asRecord(record).json)) };
  } catch {
    return { isReadable: false };
  }
}
