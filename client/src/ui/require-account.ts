// ─── require-account.ts ───
// The gate for features that need an account (cloud save, campaigns). The app works
// signed out, so gate entry points with this, never the inventory itself.
import { router } from 'expo-router';

import { FIREBASE_UNAVAILABLE_MESSAGE } from '@/firebase/firebase-app';
import { requireAuth } from '@/state/account-sync';
import { useAppStore } from '@/state/app-store';

import { showNotice } from './confirm';

// Runs `action` once signed in, opening the sign-in screen first if needed. `reason`
// is shown at the top of the screen, so the prompt says what asked for it.
export function requireAccount(reason: string, action: () => void): void {
  if (!useAppStore.getState().isFirebaseAvailable) {
    // No account is possible here, so say what is missing instead of a form that can't work.
    showNotice(FIREBASE_UNAVAILABLE_MESSAGE);
    return;
  }
  requireAuth(action, () => router.push({ pathname: '/sign-in', params: { reason } }));
}
