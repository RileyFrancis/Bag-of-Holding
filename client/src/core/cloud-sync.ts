// ─── cloud-sync.ts ───
// Mirrors the account save to `users/<uid>/save`, ported from the root cloud-save.js.
// Firebase and the app state are passed in (CloudSaveRef, CloudSyncHost), so the
// whole sync can be driven by a fake database in Node tests.
//
// Last writer wins, except on sign-in when both sides hold a real save: then the
// user picks one (a conflict), and nothing is pushed or pulled until they do.
import { createCloudSaveRecord, describeSavePayload, parseCloudSaveRecord, type SavePayload } from './save-payload.ts';
import { asRecord } from './untyped.ts';

export const CLOUD_SAVE_DEBOUNCE_MS = 1200; // ms of quiet before a change is pushed
export const CLOUD_APPLY_RETRY_MS = 1000; // ms between tries at a save held for a drag

export type CloudStatus = 'off' | 'syncing' | 'synced' | 'error';

// The one Firebase location the sync touches. listen() returns its unsubscribe.
export type CloudSaveRef = {
  read: () => Promise<unknown>;
  write: (record: ReturnType<typeof createCloudSaveRecord>) => Promise<void>;
  listen: (onValue: (record: unknown) => void, onError: (error: unknown) => void) => () => void;
  remove: () => Promise<void>;
};

// Both saves, described for the user to choose between.
export type CloudConflict = { localSummary: string; remoteSummary: string };

// What the sync reads from and writes to the app.
export type CloudSyncHost = {
  getPayload: () => SavePayload;
  hasLocalSave: () => boolean;
  // True mid-drag: replacing the save under a held item would strand it.
  isBusy: () => boolean;
  // False while the working copy is someone else's sheet, which must never reach our account.
  canPush: () => boolean;
  // Applies a pulled save and stores it locally, without scheduling a push.
  applyPayload: (payload: unknown) => void;
  setStatus: (status: CloudStatus, detail: string) => void;
  setConflict: (conflict: CloudConflict | null) => void;
};

export type CloudSync = {
  // Starts syncing one account's save, stopping any earlier one first.
  start: (ref: CloudSaveRef) => void;
  stop: () => void;
  // Queues a debounced push; call on every saved change.
  schedulePush: () => void;
  // Resolves a conflict; only the user's choice may call these.
  keepLocal: () => void;
  keepRemote: () => void;
  // Stops syncing, then deletes the save, so no queued push recreates it.
  stopAndDelete: (ref: CloudSaveRef) => Promise<void>;
};

type SyncPhase = 'off' | 'reading' | 'conflict' | 'live';

// ─── STATUS TEXT ───

// The sync status line under the account, '' when there is nothing to say.
export function getCloudStatusText(status: CloudStatus, detail: string): string {
  const text = { off: '', syncing: 'Syncing…', synced: 'Inventory synced to this account', error: 'Sync failed' }[
    status
  ];
  return detail && text ? `${text} — ${detail}` : text;
}

// A readable reason for a failed read or write.
export function getCloudErrorDetail(error: unknown): string {
  const fields = asRecord(error);
  const message = typeof fields.message === 'string' ? fields.message : '';
  if (fields.code === 'PERMISSION_DENIED' || message.startsWith('PERMISSION_DENIED')) {
    return 'your database rules do not allow users/<uid>/save';
  }
  return message || 'unknown error';
}

// One save, described for the conflict modal: whose it is and when it was written.
export function describeCloudConflictSide(payload: unknown, savedAt: number | null, locale?: string): string {
  const when = savedAt ? new Date(savedAt).toLocaleString(locale) : null;
  return `${describeSavePayload(payload)}\n${when ? `last saved ${when}` : 'on this device now'}`;
}

// ─── THE SYNC ───

// A cloud sync for one app. Each start() begins a new generation; a read or write
// that settles after a stop() or a later start() is ignored.
export function createCloudSync(host: CloudSyncHost, clientId: string): CloudSync {
  let ref: CloudSaveRef | null = null;
  let phase: SyncPhase = 'off';
  let generation = 0;
  let unsubscribe: (() => void) | null = null;
  let pushTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let heldRecord: unknown = null;
  let conflictRecord: unknown = null;
  // The JSON last written or applied here, so a remote copy of it isn't applied again.
  let lastSyncedJson: string | null = null;

  const isCurrent = (gen: number) => gen === generation && ref !== null;

  function setStatus(status: CloudStatus, detail = '') {
    host.setStatus(status, detail);
  }

  function clearTimers() {
    if (pushTimer) clearTimeout(pushTimer);
    if (retryTimer) clearTimeout(retryTimer);
    pushTimer = null;
    retryTimer = null;
    heldRecord = null;
  }

  function stop() {
    generation += 1;
    clearTimers();
    unsubscribe?.();
    unsubscribe = null;
    if (conflictRecord !== null) host.setConflict(null);
    conflictRecord = null;
    lastSyncedJson = null;
    ref = null;
    phase = 'off';
    setStatus('off');
  }

  function push() {
    pushTimer = null;
    if (!ref || phase !== 'live' || !host.canPush()) return;
    const gen = generation;
    const record = createCloudSaveRecord(host.getPayload(), clientId);
    lastSyncedJson = record.json;
    ref.write(record).then(
      () => isCurrent(gen) && setStatus('synced'),
      error => isCurrent(gen) && setStatus('error', getCloudErrorDetail(error)),
    );
  }

  function apply(record: unknown, isForced = false) {
    if (!isForced && host.isBusy()) {
      heldRecord = record;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        const held = heldRecord;
        heldRecord = null;
        if (held) apply(held);
      }, CLOUD_APPLY_RETRY_MS);
      return;
    }
    const parsed = parseCloudSaveRecord(record);
    if (!parsed.isReadable) {
      setStatus('error', 'the account holds a save this version cannot read');
      return;
    }
    lastSyncedJson = String(asRecord(record).json);
    host.applyPayload(parsed.payload);
    setStatus('synced');
  }

  function listen() {
    if (!ref) return;
    const gen = generation;
    phase = 'live';
    unsubscribe = ref.listen(
      record => {
        if (!isCurrent(gen)) return;
        const fields = asRecord(record);
        if (!record || !fields.json) return;
        // Our own write echoing back, or a copy of what this device already holds.
        if (fields.updatedBy === clientId || fields.json === lastSyncedJson) {
          setStatus('synced');
          return;
        }
        apply(record);
      },
      error => isCurrent(gen) && setStatus('error', getCloudErrorDetail(error)),
    );
  }

  function openConflict(record: unknown, localPayload: SavePayload) {
    const parsed = parseCloudSaveRecord(record);
    const updatedAt = Number(asRecord(record).updatedAt) || null;
    conflictRecord = record;
    phase = 'conflict';
    host.setConflict({
      localSummary: describeCloudConflictSide(localPayload, null),
      remoteSummary: parsed.isReadable ? describeCloudConflictSide(parsed.payload, updatedAt) : 'Unreadable save',
    });
    setStatus('syncing', 'waiting for you to choose');
  }

  // What the account holds against what this device holds, once per sign-in.
  async function reconcile(gen: number) {
    if (!ref) return;
    setStatus('syncing');
    let remote: unknown;
    try {
      remote = await ref.read();
    } catch (error) {
      if (isCurrent(gen)) setStatus('error', getCloudErrorDetail(error));
      return;
    }
    if (!isCurrent(gen)) return;

    // Nothing up there yet: this device's save becomes the account's.
    const remoteJson = asRecord(remote).json;
    if (!remote || !remoteJson) {
      phase = 'live';
      push();
      listen();
      return;
    }

    // The same on both sides, or nothing of our own worth keeping.
    const localPayload = host.getPayload();
    if (remoteJson === JSON.stringify(localPayload) || !host.hasLocalSave()) {
      apply(remote, true);
      listen();
      return;
    }

    openConflict(remote, localPayload);
  }

  function resolveConflict(keep: 'local' | 'remote') {
    if (phase !== 'conflict' || !ref) return;
    const record = conflictRecord;
    conflictRecord = null;
    host.setConflict(null);
    phase = 'live';
    if (keep === 'local') push();
    else apply(record, true);
    listen();
  }

  return {
    start(nextRef) {
      stop();
      ref = nextRef;
      phase = 'reading';
      void reconcile(generation);
    },
    stop,
    schedulePush() {
      // Before the sign-in has reconciled, or while the user chooses, a push would
      // silently settle the conflict; the chosen side is pushed or pulled after.
      if (!ref || phase !== 'live' || !host.canPush()) return;
      if (pushTimer) clearTimeout(pushTimer);
      setStatus('syncing');
      pushTimer = setTimeout(push, CLOUD_SAVE_DEBOUNCE_MS);
    },
    keepLocal: () => resolveConflict('local'),
    keepRemote: () => resolveConflict('remote'),
    async stopAndDelete(deleteRef) {
      stop();
      await deleteRef.remove();
    },
  };
}
