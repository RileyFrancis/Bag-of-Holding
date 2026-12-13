// ─── account-sync.ts ───
// Accounts and cloud save, wired to the store: boot, the auth listener, sign-in and
// sign-out, account deletion, and the conflict choice. Ported from the root auth.js
// and cloud-save.js; the decisions themselves live in core/cloud-sync.ts.
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { Platform } from 'react-native';

import { getAuthErrorMessage, hasPasswordSignIn, removeAccountFromCampaigns, toAccountUser } from '@/core/account.ts';
import { createCloudSync, type CloudSaveRef } from '@/core/cloud-sync.ts';
import { createAccountDatabase, createCloudSaveRef } from '@/firebase/database-adapters';
import { getFirebase } from '@/firebase/firebase-app';

import { applyPulledSave, getCurrentSavePayload, loadDeviceSave, saveOnDevice, useAppStore } from './app-store';

// Identifies this app instance, so its own writes don't bounce back as remote changes.
const CLOUD_CLIENT_ID = Math.random().toString(36).slice(2, 10);

// Google sign-in needs a popup, which only the web build has; iOS and Android need
// a development build with a native Google module (see PORT-PLAN.md).
export const CAN_USE_GOOGLE_SIGN_IN = Platform.OS === 'web';

const cloudSync = createCloudSync(
  {
    getPayload: getCurrentSavePayload,
    hasLocalSave: () => useAppStore.getState().hasLocalSave,
    isBusy: () => useAppStore.getState().mode !== 'idle',
    canPush: () => useAppStore.getState().party.viewingPlayerId === null,
    applyPayload: payload => void applyPulledSave(payload),
    setStatus: (cloudStatus, cloudDetail) => useAppStore.setState({ cloudStatus, cloudDetail }),
    setConflict: cloudConflict => useAppStore.setState({ cloudConflict }),
  },
  CLOUD_CLIENT_ID,
);

const DEVICE_SAVE_DEBOUNCE_MS = 300; // ms of quiet after a sheet edit before it is saved

let pendingSaveTimer: ReturnType<typeof setTimeout> | undefined;

// What to run once the user gets through sign-in, if anything.
let pendingAuthAction: (() => void) | null = null;

// Told of every saved change, even one this device doesn't save (a GM editing a
// player's sheet), so the party can be sent it.
const savedChangeListeners = new Set<() => void>();

// ─── BOOT ───

function startCloudSyncFor(uid: string): void {
  const firebase = getFirebase();
  if (firebase) cloudSync.start(createCloudSaveRef(firebase.db, uid));
}

// Reads the device save, then starts listening for the account. The save loads first
// so the sign-in reconcile compares against it. Returns the auth unsubscribe.
export async function startAccountSync(): Promise<() => void> {
  await loadDeviceSave();
  const firebase = getFirebase();
  if (!firebase) {
    useAppStore.setState({ auth: { user: null, ready: true }, isFirebaseAvailable: false });
    return () => {};
  }
  useAppStore.setState({ isFirebaseAvailable: true });
  return onAuthStateChanged(firebase.auth, user => {
    // Every way in lands here: email, Google, or a session restored at launch.
    const accountUser = toAccountUser(user);
    useAppStore.setState({ auth: { user: accountUser, ready: true } });
    if (accountUser) startCloudSyncFor(accountUser.uid);
    else cloudSync.stop();
  });
}

// Call after any saved change: saves on this device, then queues the cloud push.
export async function saveAndSync(): Promise<void> {
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = undefined;
  if (await saveOnDevice()) cloudSync.schedulePush();
}

// Saves and syncs once edits pause, so typing into the sheet writes the device
// save once a word rather than once a keystroke.
export function scheduleSaveAndSync(): void {
  clearTimeout(pendingSaveTimer);
  pendingSaveTimer = setTimeout(() => void saveAndSync(), DEVICE_SAVE_DEBOUNCE_MS);
  savedChangeListeners.forEach(listener => listener());
}

// Calls `listener` after every saved change; returns the unsubscribe.
export function addSavedChangeListener(listener: () => void): () => void {
  savedChangeListeners.add(listener);
  return () => savedChangeListeners.delete(listener);
}

// Saves now if an edit is waiting; call when the app goes to the background.
export function flushPendingSave(): void {
  if (pendingSaveTimer !== undefined) void saveAndSync();
}

// ─── THE CONFLICT ───

// Settles a sign-in conflict. Only the user's own choice in the conflict modal may call this.
export function resolveCloudConflict(keep: 'device' | 'account'): void {
  if (keep === 'device') cloudSync.keepLocal();
  else cloudSync.keepRemote();
}

// ─── SIGNING IN ───

// Starts `action` once signed in; with no account yet, it waits on the sign-in screen,
// which `openSignIn` (given the reason to show) opens.
export function requireAuth(action: () => void, openSignIn: () => void): void {
  if (useAppStore.getState().auth.user) {
    action();
    return;
  }
  pendingAuthAction = action;
  openSignIn();
}

// Hands over whatever sign-in was for, clearing it; null when nothing was waiting.
export function takePendingAuthAction(): (() => void) | null {
  const action = pendingAuthAction;
  pendingAuthAction = null;
  return action;
}

// Forgets what sign-in was for, so it can't fire on a later, unrelated sign-in.
export function clearPendingAuthAction(): void {
  pendingAuthAction = null;
}

// The error to show, or null when the call worked.
async function runAuthCall(call: () => Promise<unknown>): Promise<string | null> {
  try {
    await call();
    return null;
  } catch (error) {
    return getAuthErrorMessage(error);
  }
}

function requireFirebase() {
  const firebase = getFirebase();
  if (!firebase) throw new Error('Accounts are unavailable in this build.');
  return firebase;
}

// Signs in with email and password; returns the error to show, or null.
export function signInWithPassword(email: string, password: string): Promise<string | null> {
  return runAuthCall(() => signInWithEmailAndPassword(requireFirebase().auth, email, password));
}

// Creates an account, then names it; returns the error to show, or null.
export function createAccount(email: string, password: string, displayName: string): Promise<string | null> {
  return runAuthCall(async () => {
    const credential = await createUserWithEmailAndPassword(requireFirebase().auth, email, password);
    if (!displayName) return;
    await updateProfile(credential.user, { displayName });
    // The auth listener already ran with the nameless user.
    useAppStore.setState({ auth: { user: toAccountUser(credential.user), ready: true } });
  });
}

// Signs in with a Google popup (web only); returns the error to show, or null.
export function signInWithGoogle(): Promise<string | null> {
  return runAuthCall(() => signInWithPopup(requireFirebase().auth, new GoogleAuthProvider()));
}

// Emails a password reset link; returns the error to show, or null.
export function sendPasswordReset(email: string): Promise<string | null> {
  return runAuthCall(() => sendPasswordResetEmail(requireFirebase().auth, email));
}

// Signs out; the save stays on this device. Returns the error to show, or null.
export function signOutAccount(): Promise<string | null> {
  return runAuthCall(() => signOut(requireFirebase().auth));
}

// ─── DELETING THE ACCOUNT ───

// Whether the signed-in account re-authenticates with a password (else Google).
export function doesAccountUsePassword(): boolean {
  return hasPasswordSignIn(getFirebase()?.auth.currentUser);
}

export type DeleteAccountResult = { error: string } | { error: null; unreachableCodes: string[] };

// Re-authenticates, then deletes the cloud save, the campaign seats and the account.
// Data goes first: once the account is gone, the database rules no longer let anyone
// delete what it owned.
export async function deleteAccount(password: string): Promise<DeleteAccountResult> {
  const firebase = getFirebase();
  const user = firebase?.auth.currentUser;
  if (!firebase || !user) return { error: 'No account is signed in.' };

  // Firebase refuses to delete an account without a recent sign-in.
  const usesPassword = hasPasswordSignIn(user);
  if (!usesPassword && !CAN_USE_GOOGLE_SIGN_IN) {
    return { error: 'This account signs in with Google, which this app can’t do yet. Delete it from the web app.' };
  }
  const reauthError = await runAuthCall(() =>
    usesPassword
      ? reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', password))
      : reauthenticateWithPopup(user, new GoogleAuthProvider()),
  );
  if (reauthError) return { error: reauthError };

  const saveRef: CloudSaveRef = createCloudSaveRef(firebase.db, user.uid);
  const codes = Object.keys(useAppStore.getState().campaigns);
  let unreachableCodes: string[];
  try {
    await cloudSync.stopAndDelete(saveRef);
    unreachableCodes = await removeAccountFromCampaigns(createAccountDatabase(firebase.db), codes, user.uid);
    useAppStore.setState({ campaigns: {} });
    await saveOnDevice();
    await deleteUser(user); // the auth listener then signs this app out
  } catch (error) {
    startCloudSyncFor(user.uid); // the account survived, so resume its sync
    return { error: 'Your account could not be deleted: ' + getAuthErrorMessage(error) };
  }
  return { error: null, unreachableCodes };
}
