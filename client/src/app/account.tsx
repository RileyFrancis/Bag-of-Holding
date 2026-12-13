// ─── account.tsx ───
// The account: who is signed in, the cloud sync status, sign-out and account deletion.
// Ported from the root Settings account row and delete-account modal (auth.js).
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { FormButton, FormField, FormMessage, PanelScreen } from '@/components/form-controls';
import { getAccountDisplayName } from '@/core/account.ts';
import { getCloudStatusText } from '@/core/cloud-sync.ts';
import { FIREBASE_UNAVAILABLE_MESSAGE } from '@/firebase/firebase-app';
import { deleteAccount, doesAccountUsePassword, signOutAccount } from '@/state/account-sync';
import { useAppStore } from '@/state/app-store';
import { leavePartySession } from '@/state/party-session';
import { usePalette } from '@/theme/palette';
import { confirmAction, showNotice } from '@/ui/confirm';
import { requireAccount } from '@/ui/require-account';

// Re-authenticates (Firebase refuses to delete an account without a recent sign-in),
// then deletes the account and what it owns.
function DeleteAccountForm({ onCancel }: { onCancel: () => void }) {
  const usesPassword = doesAccountUsePassword();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);

  async function submit() {
    if (isBusy) return;
    if (usesPassword && !password) {
      setError('Enter your password.');
      return;
    }
    setIsBusy(true);
    setError('');
    // Off the table first, or the seat's removal would read as being kicked.
    leavePartySession();
    const result = await deleteAccount(password);
    if (result.error !== null) {
      setError(result.error);
      setIsBusy(false);
      return;
    }
    let message = 'Your account has been deleted.';
    if (result.unreachableCodes.length) {
      message +=
        '\n\nThese campaigns could not be reached, so your seat may still be in them: ' +
        result.unreachableCodes.join(', ') +
        '. Their GM can remove you.';
    }
    showNotice(message);
    router.replace('/home');
  }

  return (
    <View style={styles.section}>
      <FormMessage
        text={
          'This permanently deletes your account and the characters saved to it. Campaigns you run are deleted for ' +
          'everyone in them. In campaigns you play in, your seat, your character and your shared homebrew are removed. ' +
          'Chat messages and rolls you sent stay until their campaign is deleted.'
        }
      />
      <FormMessage text="Characters on this device stay here, as they are when signed out." />
      {usesPassword ? (
        <FormField
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete="current-password"
          placeholder="••••••••"
          onSubmitEditing={() => void submit()}
        />
      ) : (
        <FormMessage text="Google will ask you to sign in once more to confirm it’s you." />
      )}
      <FormMessage text={error} kind="error" />
      <FormButton label="Delete My Account" variant="danger" onPress={() => void submit()} isDisabled={isBusy} />
      <FormButton label="Cancel" onPress={onCancel} isDisabled={isBusy} />
    </View>
  );
}

// The account route.
export default function AccountScreen() {
  const palette = usePalette();
  const auth = useAppStore(state => state.auth);
  const isFirebaseAvailable = useAppStore(state => state.isFirebaseAvailable);
  const cloudStatus = useAppStore(state => state.cloudStatus);
  const cloudDetail = useAppStore(state => state.cloudDetail);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirmSignOut() {
    if (!(await confirmAction('Sign out? Your inventory stays on this device.', 'Sign Out'))) return;
    // Off the table first: the seat belongs to the account.
    leavePartySession();
    const error = await signOutAccount();
    if (error) showNotice('Sign-out failed: ' + error);
  }

  if (!isFirebaseAvailable) {
    return (
      <PanelScreen title="Account">
        <FormMessage text={FIREBASE_UNAVAILABLE_MESSAGE} />
        <FormButton label="Back to the roster" onPress={() => router.navigate('/home')} />
      </PanelScreen>
    );
  }

  if (!auth.ready) {
    return (
      <PanelScreen title="Account">
        <FormMessage text="Checking for a signed-in account…" />
      </PanelScreen>
    );
  }

  if (!auth.user) {
    return (
      <PanelScreen title="Account">
        <FormMessage text="Signed out. The app works fully without an account; signing in syncs your characters between devices." />
        {/* A no-op action keeps the reader here; with nothing pending, sign-in goes to the roster. */}
        <FormButton
          label="Sign In"
          variant="primary"
          onPress={() => requireAccount('Sign in to sync this inventory to your account.', () => {})}
        />
        <FormButton label="Back to the roster" onPress={() => router.navigate('/home')} />
      </PanelScreen>
    );
  }

  const statusText = getCloudStatusText(cloudStatus, cloudDetail);
  return (
    <PanelScreen title="Account">
      <View style={styles.section}>
        <Text style={[styles.name, { color: palette.text }]}>{getAccountDisplayName(auth.user)}</Text>
        {auth.user.email ? <Text style={{ color: palette.textDim }}>{auth.user.email}</Text> : null}
        <FormMessage text={statusText} kind={cloudStatus === 'error' ? 'error' : 'note'} />
      </View>
      {isDeleting ? (
        <DeleteAccountForm onCancel={() => setIsDeleting(false)} />
      ) : (
        <>
          <FormButton label="Sign Out" onPress={() => void confirmSignOut()} />
          <FormButton label="Delete Account…" variant="link" onPress={() => setIsDeleting(true)} />
          <FormButton label="Back to the roster" onPress={() => router.navigate('/home')} />
        </>
      )}
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  name: { fontSize: 18, fontWeight: '600' },
});
