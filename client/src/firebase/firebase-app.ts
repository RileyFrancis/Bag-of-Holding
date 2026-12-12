// ─── firebase-app.ts ───
// The one Firebase app, database and auth. Started lazily on the client (never during
// the web build's static render), and only when the env carries a config; without
// one the app runs offline and accounts are unavailable.
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, type Auth } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, type Database } from 'firebase/database';

import { readFirebaseConfig } from '@/core/account.ts';

import { createFirebaseAuth } from './create-auth';

export type FirebaseServices = { app: FirebaseApp; db: Database; auth: Auth };

// Expo inlines EXPO_PUBLIC_ values only when each is read by its full dotted name.
const FIREBASE_ENV = {
  EXPO_PUBLIC_FIREBASE_API_KEY: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  EXPO_PUBLIC_FIREBASE_DATABASE_URL: process.env.EXPO_PUBLIC_FIREBASE_DATABASE_URL,
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID,
  EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  EXPO_PUBLIC_FIREBASE_APP_ID: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

// A host running the local Firebase emulators (auth on 9099, database on 9000), for
// development and testing against throwaway data; unset means the real project.
const EMULATOR_HOST = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST?.trim();

// Whether this build carries a Firebase config: known at once, before Firebase starts.
export const HAS_FIREBASE_CONFIG = readFirebaseConfig(FIREBASE_ENV).config !== null;

// Why accounts are off, phrased as the thing that fixes it.
export const FIREBASE_UNAVAILABLE_MESSAGE =
  'Accounts are unavailable in this build: it has no Firebase settings. ' +
  'Copy client/.env.example to client/.env, fill it in, and restart Expo.';

let services: FirebaseServices | null | undefined;

// The Firebase services, started on first call; null when this build has no config
// or Firebase failed to start (the reason is logged once).
export function getFirebase(): FirebaseServices | null {
  if (services !== undefined) return services;
  const { config, missing } = readFirebaseConfig(FIREBASE_ENV);
  if (!config) {
    console.info('No Firebase config in the env, so accounts and sync are off.');
    services = null;
    return services;
  }
  if (missing.length) console.warn(`The Firebase config is missing ${missing.join(', ')}; sync may misbehave.`);
  try {
    const app = initializeApp(config);
    services = { app, db: getDatabase(app), auth: createFirebaseAuth(app) };
    if (EMULATOR_HOST) {
      connectAuthEmulator(services.auth, `http://${EMULATOR_HOST}:9099`, { disableWarnings: true });
      connectDatabaseEmulator(services.db, EMULATOR_HOST, 9000);
    }
  } catch (error) {
    console.warn('Firebase failed to start, so accounts and sync are off:', error);
    services = null;
  }
  return services;
}
