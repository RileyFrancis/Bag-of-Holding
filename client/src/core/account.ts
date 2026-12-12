// ─── account.ts ───
// What the app knows about the signed-in account and how it reads Firebase's answers,
// ported from the root auth.js, firebase-config.js and campaigns.js. No Firebase
// import: the SDK is wired in src/firebase/, and the database is passed in.
import { asRecord } from './untyped.ts';

// Identity only; the rest of Firebase's user object never enters the app state.
export type AccountUser = { uid: string; email: string | null; displayName: string | null };

// `ready` flips once Firebase reports the session it restored (or none); before
// that, a null user means "not known yet", not "signed out".
export type AuthState = { user: AccountUser | null; ready: boolean };

export type FirebaseWebConfig = {
  apiKey?: string;
  authDomain?: string;
  databaseURL: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
};

// The env names the config is read from, as Expo inlines them (EXPO_PUBLIC_ prefix).
export const FIREBASE_ENV_KEYS = {
  EXPO_PUBLIC_FIREBASE_API_KEY: 'apiKey',
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'authDomain',
  EXPO_PUBLIC_FIREBASE_DATABASE_URL: 'databaseURL',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'projectId',
  EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: 'storageBucket',
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: 'messagingSenderId',
  EXPO_PUBLIC_FIREBASE_APP_ID: 'appId',
} as const;

export type FirebaseEnv = Partial<Record<keyof typeof FIREBASE_ENV_KEYS, string | undefined>>;

// ─── CONFIG ───

// The Firebase config from the env, and the keys it lacks. Null without a databaseURL,
// the one value sync can't work without; the app then runs offline.
export function readFirebaseConfig(env: FirebaseEnv): { config: FirebaseWebConfig | null; missing: string[] } {
  const config: Record<string, string> = {};
  const missing: string[] = [];
  Object.entries(FIREBASE_ENV_KEYS).forEach(([envKey, configKey]) => {
    const value = env[envKey as keyof FirebaseEnv]?.trim();
    if (value) config[configKey] = value;
    else missing.push(envKey);
  });
  return { config: config.databaseURL ? (config as FirebaseWebConfig) : null, missing };
}

// ─── USERS ───

// The app's copy of a Firebase user, or null.
export function toAccountUser(user: unknown): AccountUser | null {
  if (!user) return null;
  const fields = asRecord(user);
  const readText = (value: unknown) => (typeof value === 'string' && value ? value : null);
  return { uid: String(fields.uid), email: readText(fields.email), displayName: readText(fields.displayName) };
}

// The signed-in user's name, falling back to their email's local part; '' when signed out.
export function getAccountDisplayName(user: AccountUser | null): string {
  if (!user) return '';
  return user.displayName || (user.email ? user.email.split('@')[0] : 'Signed in');
}

// Whether the account can sign in with a password (else re-authenticating needs Google).
export function hasPasswordSignIn(user: unknown): boolean {
  const providers = asRecord(user).providerData;
  return Array.isArray(providers) && providers.some(provider => asRecord(provider).providerId === 'password');
}

// Firebase's codes are precise but unreadable; these are the ones a user can hit.
export function getAuthErrorMessage(error: unknown): string {
  const fields = asRecord(error);
  switch (fields.code) {
    case 'auth/invalid-email':
      return 'That does not look like an email address.';
    case 'auth/missing-password':
      return 'Enter your password.';
    case 'auth/weak-password':
      return 'Password needs to be at least 6 characters.';
    case 'auth/email-already-in-use':
      return 'That email already has an account — sign in instead.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Wrong email or password.';
    case 'auth/configuration-not-found':
      return (
        'This Firebase project has no Authentication enabled yet. ' +
        'Open Firebase Console → Authentication → Get started, ' +
        'then switch on Email/Password and Google.'
      );
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a minute and try again.';
    case 'auth/network-request-failed':
      return 'No connection to Firebase. Check your network.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in was closed before it finished.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return (
        'This site is not an authorised domain for your Firebase project. ' +
        'Add it under Authentication → Settings → Authorized domains.'
      );
    case 'auth/user-mismatch':
      return 'That is a different account from the one signed in here.';
    case 'auth/requires-recent-login':
      return 'For your security, sign in again and retry.';
    case 'auth/operation-not-allowed':
      return (
        'That sign-in method is switched off in your Firebase project. ' +
        'Enable it under Authentication → Sign-in method.'
      );
    default:
      return (typeof fields.message === 'string' && fields.message) || 'Sign-in failed.';
  }
}

// ─── DELETING THE ACCOUNT ───

// The database calls account deletion needs, by path.
export type AccountDatabase = {
  read: (path: string) => Promise<{ exists: boolean; value: unknown }>;
  remove: (path: string) => Promise<void>;
};

// Takes the account out of one campaign: deletes it if the account is its GM (asking
// the party, never the bookmark's role), else gives up the seat and its shared homebrew.
async function removeAccountFromCampaign(db: AccountDatabase, code: string, uid: string): Promise<void> {
  const metaGm = await db.read(`parties/${code}/meta/gmUid`);
  const gmUid = metaGm.exists ? metaGm.value : (await db.read(`parties/${code}/gm/uid`)).value;
  if (gmUid === uid) {
    await db.remove(`parties/${code}`);
    return;
  }
  await Promise.all([db.remove(`parties/${code}/players/${uid}`), db.remove(`parties/${code}/homebrew/${uid}`)]);
}

// Takes the account out of every bookmarked campaign; returns the codes that couldn't
// be reached. Must run before the account is deleted, while the rules still allow it.
export async function removeAccountFromCampaigns(db: AccountDatabase, codes: string[], uid: string): Promise<string[]> {
  const unreachable: string[] = [];
  await Promise.all(
    codes.map(async code => {
      try {
        await removeAccountFromCampaign(db, code, uid);
      } catch {
        unreachable.push(code);
      }
    }),
  );
  return unreachable;
}
