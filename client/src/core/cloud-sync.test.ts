// ─── cloud-sync.test.ts ───
// The cloud sync against a fake `users/<uid>/save` location, with mocked timers:
// the sign-in reconcile, the conflict (never settled for the user), echoes,
// debouncing, held saves during a drag, and a stop racing a read or a write.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import {
  CLOUD_APPLY_RETRY_MS,
  CLOUD_SAVE_DEBOUNCE_MS,
  createCloudSync,
  getCloudErrorDetail,
  getCloudStatusText,
  type CloudConflict,
  type CloudSaveRef,
  type CloudStatus,
  type CloudSync,
} from './cloud-sync.ts';
import { createBlankHomebrew } from './homebrew.ts';
import { buildSavePayload, createCloudSaveRecord, type SavePayload } from './save-payload.ts';

// ─── FAKES ───

function createPayload(name: string): SavePayload {
  return buildSavePayload({
    activeCharacterId: 'c_a',
    characters: {
      c_a: { character: { id: 'c_a', name } as never, instances: {}, equipped: {}, equipLayout: [], db: {} },
    },
    campaigns: {},
    homebrew: createBlankHomebrew(),
  });
}

// One RTDB location: reads and writes settle on the next tick, and a listener hears
// the current value at once and every change after, as `on('value')` does.
class FakeLocation {
  record: unknown = null;
  writes: unknown[] = [];
  readError: unknown = null;
  writeError: unknown = null;
  pendingReads: (() => void)[] = [];
  holdReads = false;
  private listeners = new Set<(record: unknown) => void>();

  createRef(): CloudSaveRef {
    return {
      read: () =>
        new Promise((resolve, reject) => {
          const settle = () => (this.readError ? reject(this.readError) : resolve(structuredClone(this.record)));
          if (this.holdReads) this.pendingReads.push(settle);
          else setImmediate(settle);
        }),
      write: async record => {
        await new Promise(resolve => setImmediate(resolve));
        if (this.writeError) throw this.writeError;
        this.writes.push(record);
        this.setRecord(record);
      },
      listen: onValue => {
        this.listeners.add(onValue);
        setImmediate(() => this.listeners.has(onValue) && onValue(structuredClone(this.record)));
        return () => this.listeners.delete(onValue);
      },
      remove: async () => this.setRecord(null),
    };
  }

  setRecord(record: unknown) {
    this.record = record;
    this.listeners.forEach(listener => listener(structuredClone(record)));
  }

  get listenerCount() {
    return this.listeners.size;
  }
}

class FakeHost {
  payload = createPayload('Local');
  hasLocal = true;
  busy = false;
  pushAllowed = true;
  applied: unknown[] = [];
  statuses: [CloudStatus, string][] = [];
  conflict: CloudConflict | null = null;

  host = {
    getPayload: () => this.payload,
    hasLocalSave: () => this.hasLocal,
    isBusy: () => this.busy,
    canPush: () => this.pushAllowed,
    applyPayload: (payload: unknown) => {
      this.applied.push(payload);
      this.payload = payload as SavePayload;
    },
    setStatus: (status: CloudStatus, detail: string) => this.statuses.push([status, detail]),
    setConflict: (conflict: CloudConflict | null) => (this.conflict = conflict),
  };

  get status() {
    return this.statuses.at(-1);
  }
}

const flush = async (times = 4) => {
  for (let i = 0; i < times; i++) await new Promise(resolve => setImmediate(resolve));
};

const remoteRecord = (name: string, by = 'other-device', at = 1_700_000_000_000) =>
  createCloudSaveRecord(createPayload(name), by, at);

let location: FakeLocation;
let fake: FakeHost;
let sync: CloudSync;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
  location = new FakeLocation();
  fake = new FakeHost();
  sync = createCloudSync(fake.host, 'this-device');
});

afterEach(() => {
  sync.stop();
  mock.timers.reset();
});

// ─── SIGN-IN ───

describe('reconciling on sign-in', () => {
  it('pushes this device’s save to an empty account and goes live', async () => {
    sync.start(location.createRef());
    await flush();
    assert.equal(location.writes.length, 1);
    assert.deepEqual(JSON.parse((location.record as { json: string }).json), fake.payload);
    assert.deepEqual(fake.status, ['synced', '']);
    assert.equal(location.listenerCount, 1);
    assert.equal(fake.applied.length, 0, 'its own echo is not applied');
  });

  it('takes the account’s save when this device has none of its own', async () => {
    location.record = remoteRecord('Cloud');
    fake.hasLocal = false;
    sync.start(location.createRef());
    await flush();
    assert.equal(fake.applied.length, 1);
    assert.equal(fake.payload.characters.c_a.character.name, 'Cloud');
    assert.equal(location.writes.length, 0);
    assert.equal(fake.conflict, null);
  });

  it('settles quietly when both sides already match', async () => {
    location.record = createCloudSaveRecord(fake.payload, 'other-device');
    sync.start(location.createRef());
    await flush();
    assert.equal(fake.conflict, null);
    assert.equal(location.writes.length, 0);
    assert.deepEqual(fake.status, ['synced', '']);
  });

  it('reports a failed read and does not go live', async () => {
    location.readError = { code: 'PERMISSION_DENIED', message: 'PERMISSION_DENIED: Permission denied' };
    sync.start(location.createRef());
    await flush();
    assert.deepEqual(fake.status, ['error', 'your database rules do not allow users/<uid>/save']);
    sync.schedulePush();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.equal(location.writes.length, 0);
  });

  it('reports an unreadable account save instead of overwriting it', async () => {
    location.record = { json: '{not json', updatedAt: 1, updatedBy: 'other-device' };
    fake.hasLocal = false;
    sync.start(location.createRef());
    await flush();
    assert.equal(fake.status?.[0], 'error');
    assert.equal(fake.applied.length, 0);
    assert.equal(location.writes.length, 0);
  });
});

// ─── THE CONFLICT ───

describe('two different saves on sign-in', () => {
  beforeEach(async () => {
    location.record = remoteRecord('Cloud');
    sync.start(location.createRef());
    await flush();
  });

  it('asks the user, describing both sides', () => {
    assert.ok(fake.conflict);
    assert.match(fake.conflict.localSummary, /^Local — 0 items\non this device now$/);
    assert.match(fake.conflict.remoteSummary, /^Cloud — 0 items\nlast saved /);
    assert.deepEqual(fake.status, ['syncing', 'waiting for you to choose']);
  });

  it('never pushes or pulls while the user is choosing', async () => {
    sync.schedulePush();
    assert.deepEqual(fake.status, ['syncing', 'waiting for you to choose'], 'still asking');
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS * 3);
    location.setRecord(remoteRecord('Cloud again'));
    await flush();
    assert.equal(location.writes.length, 0);
    assert.equal(fake.applied.length, 0);
    assert.equal(location.listenerCount, 0);
  });

  it('overwrites the account when the user keeps this device’s save', async () => {
    fake.payload = createPayload('Local, edited while choosing');
    sync.keepLocal();
    await flush();
    assert.equal(fake.conflict, null);
    assert.equal(location.writes.length, 1);
    assert.equal(
      JSON.parse((location.record as { json: string }).json).characters.c_a.character.name,
      'Local, edited while choosing',
    );
    assert.equal(fake.applied.length, 0);
  });

  it('applies the account’s save when the user keeps it', async () => {
    sync.keepRemote();
    await flush();
    assert.equal(fake.applied.length, 1, 'applied once, not again on the listener’s first value');
    assert.equal(fake.payload.characters.c_a.character.name, 'Cloud');
    assert.equal(location.writes.length, 0);
  });

  it('drops the question when sync stops (sign-out)', () => {
    sync.stop();
    assert.equal(fake.conflict, null);
    sync.keepLocal();
    assert.equal(location.writes.length, 0);
  });
});

// ─── LIVE ───

describe('once live', () => {
  beforeEach(async () => {
    sync.start(location.createRef());
    await flush();
    location.writes = [];
  });

  it('debounces pushes', async () => {
    sync.schedulePush();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS - 1);
    sync.schedulePush();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS - 1);
    await flush();
    assert.equal(location.writes.length, 0);
    mock.timers.tick(1);
    await flush();
    assert.equal(location.writes.length, 1);
    assert.deepEqual(fake.status, ['synced', '']);
  });

  it('never pushes someone else’s sheet', async () => {
    fake.pushAllowed = false;
    sync.schedulePush();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.equal(location.writes.length, 0);
  });

  it('drops a queued push once someone else’s sheet is on screen', async () => {
    sync.schedulePush();
    fake.pushAllowed = false;
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.equal(location.writes.length, 0);
  });

  it('applies another device’s save, but not its own echo or a copy of what it holds', async () => {
    location.setRecord(remoteRecord('Elsewhere'));
    await flush();
    assert.equal(fake.applied.length, 1);
    location.setRecord(remoteRecord('Elsewhere', 'third-device', 5));
    await flush();
    assert.equal(fake.applied.length, 1, 'the same JSON again is not reapplied');
    location.setRecord(createCloudSaveRecord(createPayload('Mine'), 'this-device'));
    await flush();
    assert.equal(fake.applied.length, 1);
  });

  it('holds a save that arrives mid-drag until the drag ends', async () => {
    fake.busy = true;
    location.setRecord(remoteRecord('First'));
    location.setRecord(remoteRecord('Second'));
    await flush();
    mock.timers.tick(CLOUD_APPLY_RETRY_MS);
    assert.equal(fake.applied.length, 0, 'still busy');
    fake.busy = false;
    mock.timers.tick(CLOUD_APPLY_RETRY_MS);
    assert.equal(fake.applied.length, 1, 'only the newest held save');
    assert.equal(fake.payload.characters.c_a.character.name, 'Second');
  });

  it('reports a failed write', async () => {
    location.writeError = { message: 'offline' };
    sync.schedulePush();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.deepEqual(fake.status, ['error', 'offline']);
  });
});

// ─── STOPPING ───

describe('stopping', () => {
  it('ignores a read that settles after sign-out', async () => {
    location.holdReads = true;
    location.record = remoteRecord('Cloud');
    fake.hasLocal = false;
    sync.start(location.createRef());
    sync.stop();
    location.pendingReads.forEach(settle => settle());
    await flush();
    assert.equal(fake.applied.length, 0);
    assert.deepEqual(fake.status, ['off', '']);
  });

  it('ignores the first account’s read once a second account has signed in', async () => {
    const second = new FakeLocation();
    location.holdReads = true;
    location.record = remoteRecord('First account');
    fake.hasLocal = false;
    sync.start(location.createRef());
    second.record = remoteRecord('Second account');
    sync.start(second.createRef());
    await flush();
    location.pendingReads.forEach(settle => settle());
    await flush();
    assert.equal(fake.applied.length, 1);
    assert.equal(fake.payload.characters.c_a.character.name, 'Second account');
  });

  it('cancels a queued push and stops listening', async () => {
    sync.start(location.createRef());
    await flush();
    location.writes = [];
    sync.schedulePush();
    sync.stop();
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.equal(location.writes.length, 0);
    assert.equal(location.listenerCount, 0);
  });

  it('deletes the save without a queued push recreating it', async () => {
    sync.start(location.createRef());
    await flush();
    sync.schedulePush();
    await sync.stopAndDelete(location.createRef());
    mock.timers.tick(CLOUD_SAVE_DEBOUNCE_MS);
    await flush();
    assert.equal(location.record, null);
  });
});

describe('status text', () => {
  it('matches the root app’s account row', () => {
    assert.equal(getCloudStatusText('off', ''), '');
    assert.equal(getCloudStatusText('syncing', 'waiting for you to choose'), 'Syncing… — waiting for you to choose');
    assert.equal(getCloudStatusText('synced', ''), 'Inventory synced to this account');
    assert.equal(getCloudStatusText('error', 'offline'), 'Sync failed — offline');
    assert.equal(getCloudErrorDetail(null), 'unknown error');
  });
});
