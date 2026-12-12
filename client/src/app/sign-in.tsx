// ─── sign-in.tsx ───
// Sign in or create an account, as a modal over whatever asked for it. Ported from
// the root login modal (auth.js). It closes itself once an account is signed in,
// then runs whatever the sign-in was for.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { FormButton, FormField, FormMessage, PanelScreen } from '@/components/form-controls';
import { FIREBASE_UNAVAILABLE_MESSAGE } from '@/firebase/firebase-app';
import {
  CAN_USE_GOOGLE_SIGN_IN,
  clearPendingAuthAction,
  createAccount,
  sendPasswordReset,
  signInWithGoogle,
  signInWithPassword,
  takePendingAuthAction,
} from '@/state/account-sync';
import { useAppStore } from '@/state/app-store';

const DISPLAY_NAME_MAX = 30; // characters, as the root form allows

type Feedback = { text: string; kind: 'error' | 'notice' };

// Leaves the sign-in screen for where the user came from, or the roster.
function closeSignIn(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The sign-in route. `reason` (optional) says what asked for an account.
export default function SignInScreen() {
  const { reason } = useLocalSearchParams<{ reason?: string }>();
  const user = useAppStore(state => state.auth.user);
  const isFirebaseAvailable = useAppStore(state => state.isFirebaseAvailable);
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [feedback, setFeedback] = useState<Feedback>({ text: '', kind: 'error' });
  const [isBusy, setIsBusy] = useState(false);
  const isSignup = mode === 'signup';

  // Leaving without signing in abandons what it was for, or it would fire unannounced
  // on some later sign-in.
  useEffect(() => clearPendingAuthAction, []);

  // Every way in (email, Google, a restored session) ends here.
  useEffect(() => {
    if (!user) return;
    const action = takePendingAuthAction();
    closeSignIn();
    if (action) action();
    else router.navigate('/home'); // an account means a roster, where a player starts
  }, [user]);

  async function runBusy(call: () => Promise<string | null>) {
    setIsBusy(true);
    setFeedback({ text: '', kind: 'error' });
    const error = await call();
    setIsBusy(false);
    if (error) setFeedback({ text: error, kind: 'error' });
  }

  function submit() {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return setFeedback({ text: 'Enter your email address.', kind: 'error' });
    if (!password) return setFeedback({ text: 'Enter your password.', kind: 'error' });
    void runBusy(() =>
      isSignup ? createAccount(trimmedEmail, password, displayName.trim()) : signInWithPassword(trimmedEmail, password),
    );
  }

  async function requestReset() {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setFeedback({ text: 'Enter your email address first, then ask for a reset.', kind: 'error' });
      return;
    }
    const error = await sendPasswordReset(trimmedEmail);
    setFeedback(
      error ? { text: error, kind: 'error' } : { text: `Reset email sent to ${trimmedEmail}.`, kind: 'notice' },
    );
  }

  function switchMode() {
    setMode(isSignup ? 'signin' : 'signup');
    setFeedback({ text: '', kind: 'error' });
  }

  if (!isFirebaseAvailable) {
    return (
      <PanelScreen title="Sign In">
        <FormMessage text={FIREBASE_UNAVAILABLE_MESSAGE} />
        <FormButton label="Back" onPress={closeSignIn} />
      </PanelScreen>
    );
  }

  return (
    <PanelScreen title={isSignup ? 'Create Account' : 'Sign In'}>
      <FormMessage text={reason ?? ''} />

      {CAN_USE_GOOGLE_SIGN_IN ? (
        <FormButton label="Continue with Google" onPress={() => void runBusy(signInWithGoogle)} isDisabled={isBusy} />
      ) : null}

      <FormField
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="you@example.com"
        returnKeyType="next"
      />
      <FormField
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={isSignup ? 'new-password' : 'current-password'}
        placeholder="••••••••"
        returnKeyType={isSignup ? 'next' : 'go'}
        onSubmitEditing={isSignup ? undefined : submit}
      />
      {isSignup ? (
        <FormField
          label="Display Name"
          value={displayName}
          onChangeText={setDisplayName}
          maxLength={DISPLAY_NAME_MAX}
          autoComplete="name"
          placeholder="What your party calls you"
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      ) : null}

      <FormMessage text={feedback.text} kind={feedback.kind} />
      <FormButton
        label={isSignup ? 'Create Account' : 'Sign In'}
        variant="primary"
        onPress={submit}
        isDisabled={isBusy}
      />
      <FormButton
        label={isSignup ? 'I already have an account' : 'Create an account'}
        variant="link"
        onPress={switchMode}
      />
      {isSignup ? null : <FormButton label="Forgot password?" variant="link" onPress={() => void requestReset()} />}
      <FormButton label="Cancel" onPress={closeSignIn} />
    </PanelScreen>
  );
}
