// ─── database-adapters.ts ───
// The core's database seams (CloudSaveRef, AccountDatabase) over the Firebase
// Realtime Database. The paths are the contract with the root app.
import { get, onValue, ref, remove, set, type Database } from 'firebase/database';

import type { AccountDatabase } from '@/core/account.ts';
import type { CloudSaveRef } from '@/core/cloud-sync.ts';

// `users/<uid>/save`: the account save, one JSON string in `json`.
export function createCloudSaveRef(db: Database, uid: string): CloudSaveRef {
  const saveRef = ref(db, `users/${uid}/save`);
  return {
    read: async () => (await get(saveRef)).val(),
    write: record => set(saveRef, record),
    listen: (onRecord, onError) => onValue(saveRef, snapshot => onRecord(snapshot.val()), onError),
    remove: () => remove(saveRef),
  };
}

// Reads and removes by path, for leaving campaigns when the account is deleted.
export function createAccountDatabase(db: Database): AccountDatabase {
  return {
    read: async path => {
      const snapshot = await get(ref(db, path));
      return { exists: snapshot.exists(), value: snapshot.val() };
    },
    remove: path => remove(ref(db, path)),
  };
}
