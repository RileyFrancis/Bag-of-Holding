// ─── home.tsx ───
// The roster: every character and campaign bookmark. Until stage 3 ports the cards,
// it lists the roster's names and the account, which is enough to see sync working.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { FormButton, FormMessage, PanelScreen } from '@/components/form-controls';
import { getAccountDisplayName } from '@/core/account.ts';
import { getCloudStatusText } from '@/core/cloud-sync.ts';
import { DEFAULT_GAME_DATA, DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { saveAndSync } from '@/state/account-sync';
import { switchActiveCharacter, useAppStore } from '@/state/app-store';
import { usePalette } from '@/theme/palette';

// One roster character; pressing it makes it the active one.
function RosterRow({ id, name, isActive }: { id: string; name: string; isActive: boolean }) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: isActive }}
      onPress={() => {
        switchActiveCharacter(id);
        void saveAndSync();
      }}
      style={({ pressed }) => [
        styles.row,
        { borderColor: isActive ? palette.accent : palette.border, backgroundColor: palette.surface },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.rowText, { color: palette.text }]}>{name}</Text>
      {isActive ? <Text style={{ color: palette.accent }}>active</Text> : null}
    </Pressable>
  );
}

// The account line: who is signed in and how sync stands, or how to sign in.
function AccountSummary() {
  const auth = useAppStore(state => state.auth);
  const isFirebaseAvailable = useAppStore(state => state.isFirebaseAvailable);
  const cloudStatus = useAppStore(state => state.cloudStatus);
  const cloudDetail = useAppStore(state => state.cloudDetail);
  if (!isFirebaseAvailable) return <FormMessage text="Offline build: no Firebase settings, so no accounts." />;
  if (!auth.ready) return <FormMessage text="Checking for a signed-in account…" />;
  const statusText = auth.user ? getCloudStatusText(cloudStatus, cloudDetail) : '';
  return (
    <View style={styles.account}>
      <FormMessage text={auth.user ? `Signed in as ${getAccountDisplayName(auth.user)}` : 'Signed out'} />
      <FormMessage text={statusText} kind={cloudStatus === 'error' ? 'error' : 'note'} />
      <FormButton label={auth.user ? 'Account' : 'Sign In'} variant="link" onPress={() => router.push('/account')} />
    </View>
  );
}

// The home route.
export default function HomeScreen() {
  const isLoaded = useAppStore(state => state.isLoaded);
  const characters = useAppStore(state => state.characters);
  const activeCharacterId = useAppStore(state => state.activeCharacterId);
  const itemCount = DEFAULT_ITEM_CATALOGUE.items.length;
  const { classes, species, feats, spells } = DEFAULT_GAME_DATA;
  const counts = `${itemCount} items, ${spells.length} spells, ${classes.length} classes, ${species.length} species and ${feats.length} feats`;

  return (
    <PanelScreen title="Bag of Holding">
      <AccountSummary />
      {isLoaded
        ? Object.values(characters).map(slot => (
            <RosterRow
              key={slot.character.id}
              id={slot.character.id}
              name={slot.character.name}
              isActive={slot.character.id === activeCharacterId}
            />
          ))
        : null}
      <FormMessage text={`Roster cards come in stage 3. Loaded ${counts} from data/.`} />
    </PanelScreen>
  );
}

const styles = StyleSheet.create({
  account: { gap: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', borderWidth: 1, borderRadius: 6, padding: 12 },
  rowText: { fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.7 },
});
