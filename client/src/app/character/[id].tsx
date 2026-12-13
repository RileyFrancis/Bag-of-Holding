// ─── character/[id].tsx ───
// One character's sheet. Opening the route makes that character the live one;
// an id not in the roster shows the not-found page, and because the screen
// follows the store, a cloud save that brings the character in shows the sheet.
// The Inventory, Sheet and Spells pages switch under the header.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CharacterSheet } from '@/components/character-sheet';
import { FormButton, FormMessage } from '@/components/form-controls';
import { canSelectCharacter } from '@/core/roster.ts';
import { useAppStore } from '@/state/app-store';
import { switchActiveCharacter } from '@/state/character-edits';
import { returnToOwnSheet } from '@/state/party-session';
import { usePalette } from '@/theme/palette';

// Back to the roster, replacing this entry when the sheet was opened straight from an address.
function goHome(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The character route, keyed by character id. At a table only the seated
// character opens here; switching to another waits until the session ends.
export default function CharacterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isLoaded = useAppStore(state => state.isLoaded);
  const isInRoster = useAppStore(state => !!state.characters[id]);
  const activeCharacterId = useAppStore(state => state.activeCharacterId);
  const isSelectable = useAppStore(state => canSelectCharacter(state));
  const partyCode = useAppStore(state => (state.party.active ? state.party.code : null));
  const isViewingMember = useAppStore(state => state.party.viewingPlayerId !== null);

  // Brings this character into play; reruns when a pulled save adds it to the roster.
  useEffect(() => {
    if (!isLoaded || !isInRoster || !isSelectable) return;
    if (partyCode === null && activeCharacterId !== id) switchActiveCharacter(id);
    // A player who was looking at another member's sheet comes back to their own.
    if (partyCode !== null && activeCharacterId === id && isViewingMember) returnToOwnSheet();
  }, [isLoaded, isInRoster, isSelectable, activeCharacterId, id, partyCode, isViewingMember]);

  if (!isLoaded) return <SheetMessage title="Loading…" />;
  if (!isInRoster) return <NotFound />;
  if (!isSelectable) {
    return (
      <SheetMessage
        title="Running a campaign"
        text="You are the Game Master here, so no character of yours is in play. Your roster is still yours to edit from home."
      />
    );
  }
  if (partyCode !== null && activeCharacterId !== id) return <SeatedElsewhere code={partyCode} />;
  if (activeCharacterId !== id || isViewingMember) return <SheetMessage title="Loading…" />;
  return <CharacterSheet onBack={goHome} backLabel="Back to your characters" />;
}

// At a table the seated character is the one in play; another waits for the session to end.
function SeatedElsewhere({ code }: { code: string }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.centered, { backgroundColor: palette.bg }]}>
      <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
          At the table
        </Text>
        <FormMessage text="Another of your characters is seated in a campaign. Leave the session to play this one." />
        <FormButton
          label="Go to the campaign"
          variant="primary"
          onPress={() => router.replace({ pathname: '/campaign/[code]', params: { code } })}
        />
        <FormButton label="Back to your characters" onPress={goHome} />
      </View>
    </SafeAreaView>
  );
}

function SheetMessage({ title, text }: { title: string; text?: string }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.centered, { backgroundColor: palette.bg }]}>
      <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
          {title}
        </Text>
        {text ? <FormMessage text={text} /> : null}
        <FormButton label="Back to your characters" onPress={goHome} />
      </View>
    </SafeAreaView>
  );
}

function NotFound() {
  const isSignedIn = useAppStore(state => !!state.auth.user);
  const isFirebaseAvailable = useAppStore(state => state.isFirebaseAvailable);
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.centered, { backgroundColor: palette.bg }]}>
      <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
          No such adventurer
        </Text>
        <FormMessage text="The character you’re looking for doesn’t exist, or you don’t have permission to see them. They may have been deleted, or they may belong to another account." />
        {isFirebaseAvailable && !isSignedIn ? (
          <FormMessage text="If they’re yours, sign in and they’ll load from your cloud save." />
        ) : null}
        <FormButton label="Back to your characters" variant="primary" onPress={() => router.replace('/home')} />
        {isFirebaseAvailable && !isSignedIn ? (
          <FormButton label="Sign in" onPress={() => router.push('/sign-in')} />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  panel: { width: '100%', maxWidth: 480, padding: 24, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
});
