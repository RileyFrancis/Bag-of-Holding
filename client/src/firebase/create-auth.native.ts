// ─── create-auth.native.ts ───
// Firebase Auth for iOS and Android. Without AsyncStorage persistence the session
// lives only in memory, and every app launch would sign the user out.
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FirebaseApp } from 'firebase/app';
import { getReactNativePersistence, initializeAuth, type Auth } from 'firebase/auth';

// The app's Auth instance, with its session persisted on this platform.
export function createFirebaseAuth(app: FirebaseApp): Auth {
  return initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
}
