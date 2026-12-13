// ─── party-database.ts ───
// The Realtime Database calls the party makes, by path. The paths under
// `parties/<code>` and the shapes written there are the contract with the root app.
import {
  get,
  limitToLast,
  onDisconnect,
  onValue,
  push,
  query,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  set,
  update,
  type Database,
} from 'firebase/database';

// The placeholder RTDB fills with its own clock on write.
export function getServerTimestamp(): object {
  return serverTimestamp();
}

// The value at a path, or null.
export async function readPath(db: Database, path: string): Promise<unknown> {
  return (await get(ref(db, path))).val();
}

// Whether anything is stored at a path, and what.
export async function readPathSnapshot(db: Database, path: string): Promise<{ exists: boolean; value: unknown }> {
  const snapshot = await get(ref(db, path));
  return { exists: snapshot.exists(), value: snapshot.val() };
}

// Calls `onValue` with the path's value now and on every change; returns the unsubscribe.
// `lastCount` subscribes to only the newest children.
export function listenToPath(
  db: Database,
  path: string,
  onChange: (value: unknown) => void,
  lastCount?: number,
): () => void {
  const target = lastCount ? query(ref(db, path), limitToLast(lastCount)) : ref(db, path);
  return onValue(
    target,
    snapshot => onChange(snapshot.val()),
    error => console.warn(`Lost the listener on ${path}:`, error),
  );
}

// Merges fields into a path (a key may itself be a sub-path; null deletes).
export function updatePath(db: Database, path: string, fields: Record<string, unknown>): Promise<void> {
  return update(ref(db, path), fields);
}

// Replaces a path's value.
export function setPath(db: Database, path: string, value: unknown): Promise<void> {
  return set(ref(db, path), value);
}

// Deletes a path.
export function removePath(db: Database, path: string): Promise<void> {
  return remove(ref(db, path));
}

// Adds a child with a fresh push id, which sorts by time.
export async function pushToPath(db: Database, path: string, value: unknown): Promise<void> {
  await push(ref(db, path), value);
}

// A fresh push id, for a record that names itself.
export function createPushId(db: Database): string {
  return push(ref(db)).key as string;
}

// Runs a transaction on a path; `apply` returns the new value, or undefined to abort.
export async function transactPath(
  db: Database,
  path: string,
  apply: (current: unknown) => unknown,
): Promise<{ committed: boolean }> {
  const result = await runTransaction(ref(db, path), apply);
  return { committed: result.committed };
}

// ─── PRESENCE ───

// Calls `onChange` with whether this client is connected, now and on every change.
export function listenToConnection(db: Database, onChange: (isConnected: boolean) => void): () => void {
  return onValue(ref(db, '.info/connected'), snapshot => onChange(!!snapshot.val()));
}

// Calls `onChange` with the server clock's offset from this one, in ms.
export function listenToServerOffset(db: Database, onChange: (offset: number) => void): () => void {
  return onValue(ref(db, '.info/serverTimeOffset'), snapshot => onChange(Number(snapshot.val()) || 0));
}

// Arms the write the server makes if this client drops. RTDB consumes it on use,
// so it is re-armed on every reconnect.
export function armDisconnectUpdate(db: Database, path: string, fields: Record<string, unknown>): Promise<void> {
  return onDisconnect(ref(db, path)).update(fields);
}

// Cancels the armed disconnect write, for leaving on purpose.
export function cancelDisconnectUpdate(db: Database, path: string): Promise<void> {
  return onDisconnect(ref(db, path)).cancel();
}
