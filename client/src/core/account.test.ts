// ─── account.test.ts ───
// Account helpers against the root auth.js and campaigns.js: every auth error
// message, the Firebase config read, and leaving campaigns before account deletion
// (random party trees, run through a fake database on both sides).
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  getAccountDisplayName,
  getAuthErrorMessage,
  hasPasswordSignIn,
  readFirebaseConfig,
  removeAccountFromCampaigns,
  toAccountUser,
  type AccountDatabase,
} from './account.ts';
import { createRandom, pick, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts } from './test-support/root-app.ts';

const AUTH_CODES = [
  'auth/invalid-email',
  'auth/missing-password',
  'auth/weak-password',
  'auth/email-already-in-use',
  'auth/user-not-found',
  'auth/wrong-password',
  'auth/invalid-credential',
  'auth/invalid-login-credentials',
  'auth/configuration-not-found',
  'auth/too-many-requests',
  'auth/network-request-failed',
  'auth/popup-closed-by-user',
  'auth/popup-blocked',
  'auth/unauthorized-domain',
  'auth/user-mismatch',
  'auth/requires-recent-login',
  'auth/operation-not-allowed',
  'auth/something-new',
];

describe('auth messages parity with the root app', () => {
  const root = loadRootScripts(['constants.js', 'state.js', 'auth.js']);
  const rootMessage = (error: unknown) => (root._getAuthErrorMessage as (e: unknown) => string)(error);

  it('words every Firebase error code the same', () => {
    AUTH_CODES.forEach(code => {
      [{ code }, { code, message: 'raw text' }].forEach(error => {
        assert.equal(getAuthErrorMessage(error), rootMessage(error), code);
      });
    });
    [null, undefined, {}, { message: '' }, { message: 'Plain failure' }].forEach(error => {
      assert.equal(getAuthErrorMessage(error), rootMessage(error), JSON.stringify(error));
    });
  });

  it('names the account as the root does', () => {
    const users = [
      null,
      { uid: 'u', email: 'ada@example.com', displayName: null },
      { uid: 'u', email: 'ada@example.com', displayName: 'Ada' },
      { uid: 'u', email: null, displayName: null },
    ];
    users.forEach(user => {
      root.__user = user;
      const rootName = evaluateInRootScope(root, '(state.auth.user = __user, getAccountDisplayName())');
      assert.equal(getAccountDisplayName(user), rootName, JSON.stringify(user));
    });
  });
});

describe('the account user and providers', () => {
  it('copies only identity off a Firebase user', () => {
    assert.deepEqual(toAccountUser({ uid: 'u1', email: '', displayName: 'Bo', providerData: [], getIdToken() {} }), {
      uid: 'u1',
      email: null,
      displayName: 'Bo',
    });
    assert.equal(toAccountUser(null), null);
  });

  it('knows a password account from a Google-only one', () => {
    assert.equal(hasPasswordSignIn({ providerData: [{ providerId: 'google.com' }, { providerId: 'password' }] }), true);
    assert.equal(hasPasswordSignIn({ providerData: [{ providerId: 'google.com' }] }), false);
    assert.equal(hasPasswordSignIn({}), false);
  });
});

describe('the Firebase config', () => {
  const fullEnv = {
    EXPO_PUBLIC_FIREBASE_API_KEY: 'key',
    EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'x.firebaseapp.com',
    EXPO_PUBLIC_FIREBASE_DATABASE_URL: ' https://x.firebaseio.com ',
    EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'x',
    EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: 'x.appspot.com',
    EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '1',
    EXPO_PUBLIC_FIREBASE_APP_ID: '1:1:web:1',
  };

  it('reads every key, trimmed', () => {
    const { config, missing } = readFirebaseConfig(fullEnv);
    assert.deepEqual(missing, []);
    assert.equal(config?.databaseURL, 'https://x.firebaseio.com');
    assert.equal(config?.appId, '1:1:web:1');
  });

  it('is null without a database URL, the one value sync needs', () => {
    const { config, missing } = readFirebaseConfig({ ...fullEnv, EXPO_PUBLIC_FIREBASE_DATABASE_URL: '  ' });
    assert.equal(config, null);
    assert.deepEqual(missing, ['EXPO_PUBLIC_FIREBASE_DATABASE_URL']);
    assert.equal(readFirebaseConfig({}).config, null);
  });

  it('keeps a partial config and names what is missing', () => {
    const { config, missing } = readFirebaseConfig({ EXPO_PUBLIC_FIREBASE_DATABASE_URL: 'https://x' });
    assert.deepEqual(config, { databaseURL: 'https://x' });
    assert.equal(missing.length, 6);
  });
});

// ─── LEAVING CAMPAIGNS ───

const UID = 'uid_me';

type PartyTree = Record<string, unknown>;

// A random set of campaigns: GM'd by this account (by meta or the older gm node),
// joined as a player, gone entirely, or unreachable.
function createRandomParties(random: Random): { parties: PartyTree; codes: string[]; unreachable: Set<string> } {
  const parties: PartyTree = {};
  const unreachable = new Set<string>();
  const codes = ['AAAA', 'BBBB', 'CCCC', 'DDDD'].filter(() => random() < 0.7);
  codes.forEach(code => {
    const shape = pick(random, ['gm-meta', 'gm-node', 'player', 'other-gm-node', 'missing', 'unreachable'] as const);
    const players = { [UID]: { name: 'Me' }, uid_other: { name: 'Them' } };
    const homebrew = { [UID]: { json: '{}' }, uid_other: { json: '{}' } };
    if (shape === 'gm-meta') parties[code] = { meta: { gmUid: UID }, players, homebrew };
    if (shape === 'gm-node') parties[code] = { gm: { uid: UID }, players, homebrew };
    if (shape === 'player') parties[code] = { meta: { gmUid: 'uid_gm' }, players, homebrew };
    if (shape === 'other-gm-node') parties[code] = { gm: { uid: 'uid_gm' }, players };
    if (shape === 'unreachable') unreachable.add(code);
  });
  return { parties, codes, unreachable };
}

// A tree database: paths read and removed, failing for any path under an unreachable code.
function createFakeTree(parties: PartyTree, unreachable: Set<string>) {
  const root: Record<string, unknown> = { parties: structuredClone(parties) };
  const removed: string[] = [];
  const check = (path: string) => {
    if ([...unreachable].some(code => path.startsWith(`parties/${code}`))) throw new Error('PERMISSION_DENIED');
  };
  const read = (path: string) => {
    check(path);
    let node: unknown = root;
    for (const key of path.split('/')) node = (node as Record<string, unknown> | undefined)?.[key];
    return node === undefined ? null : node;
  };
  const remove = (path: string) => {
    check(path);
    removed.push(path);
    const keys = path.split('/');
    const last = keys.pop() as string;
    let node: unknown = root;
    for (const key of keys) node = (node as Record<string, unknown> | undefined)?.[key];
    if (node && typeof node === 'object') delete (node as Record<string, unknown>)[last];
  };
  return { root, removed, read, remove };
}

describe('leaving campaigns before account deletion (parity, random parties)', () => {
  it('removes the same nodes and reports the same unreachable codes as the root', async () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { parties, codes, unreachable } = createRandomParties(createRandom(seed));

      const portTree = createFakeTree(parties, unreachable);
      const portDb: AccountDatabase = {
        read: async path => {
          const value = portTree.read(path);
          return { exists: value !== null, value };
        },
        remove: async path => portTree.remove(path),
      };
      const portUnreachable = await removeAccountFromCampaigns(portDb, codes, UID);

      const rootTree = createFakeTree(parties, unreachable);
      const firebaseDb = {
        ref: (path: string) => ({
          get: async () => {
            const value = rootTree.read(path);
            return { exists: () => value !== null, val: () => value };
          },
          remove: async () => rootTree.remove(path),
        }),
      };
      const root = loadRootScripts(['constants.js', 'state.js', 'campaign-settings.js', 'campaigns.js'], {
        firebaseDb,
        leaveParty: () => {},
        scheduleSaveAndSync: () => {},
        renderHomeScreen: () => {},
      });
      root.__codes = codes;
      evaluateInRootScope(root, '__codes.forEach(code => (state.campaigns[code] = { code }))');
      const rootUnreachable = await (root.removeAccountFromCampaigns as (uid: string) => Promise<string[]>)(UID);

      assert.deepEqual([...portUnreachable].sort(), [...rootUnreachable].sort(), `unreachable, seed ${seed}`);
      assert.deepEqual([...portTree.removed].sort(), [...rootTree.removed].sort(), `removed, seed ${seed}`);
      assert.deepEqual(portTree.root, rootTree.root, `tree, seed ${seed}`);
    }
  });
});
