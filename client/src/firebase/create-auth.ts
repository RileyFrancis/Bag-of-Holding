// ─── create-auth.ts ───
// Firebase Auth for the web build: the SDK's default browser persistence keeps the
// session across reloads. create-auth.native.ts is the iOS and Android version.
import type { FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';

// The app's Auth instance, with its session persisted on this platform.
export function createFirebaseAuth(app: FirebaseApp): Auth {
  return getAuth(app);
}
