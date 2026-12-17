// ─── home.tsx ───
// The home screen: the account line, the campaigns, then the roster as cards
// (on a first visit a welcome takes the roster's place) and the homebrew. Ported
// from the root characters.js, campaigns.js and homebrew.js.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CreateCampaignCard } from '@/components/campaign-forms';
import { CampaignSection } from '@/components/campaign-list';
import { CharacterCrest } from '@/components/character-crest';
import { FormButton, FormMessage } from '@/components/form-controls';
import { HomebrewSection } from '@/components/homebrew-section';
import { ModalCard, SmallButton } from '@/components/sheet-controls';
import { getAccountDisplayName } from '@/core/account.ts';
import { getCloudStatusText } from '@/core/cloud-sync.ts';
import {
  canSelectCharacter,
  describeCharacterClasses,
  getDeleteCharacterMessage,
  getRosterCardFooter,
  getRosterCardSlots,
  isWelcomeVisit,
} from '@/core/roster.ts';
import type { CharacterSlot } from '@/core/save-payload.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { useAppStore } from '@/state/app-store';
import { deleteRosterCharacter, switchActiveCharacter } from '@/state/character-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';
import { requireAccount } from '@/ui/require-account';

// Opens Character Setup for a roster slot, or for a new character when `id` is null.
function openCharacterSetup(id: string | null): void {
  router.push({ pathname: '/character-setup', params: id ? { id } : {} });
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
      <View style={styles.accountText}>
        <FormMessage text={auth.user ? `Signed in as ${getAccountDisplayName(auth.user)}` : 'Signed out'} />
        <FormMessage text={statusText} kind={cloudStatus === 'error' ? 'error' : 'note'} />
      </View>
      <FormButton label={auth.user ? 'Account' : 'Sign In'} variant="link" onPress={() => router.push('/account')} />
    </View>
  );
}

type RosterCardProps = { slot: CharacterSlot; isActive: boolean; isSelectable: boolean; onMenu: () => void };

// One roster card: crest, name and level, class and species, and the item count.
function RosterCard({ slot, isActive, isSelectable, onMenu }: RosterCardProps) {
  const palette = usePalette();
  const c = slot.character;
  const open = () => {
    switchActiveCharacter(c.id);
    router.push({ pathname: '/character/[id]', params: { id: c.id } });
  };
  return (
    <Pressable
      accessibilityRole={isSelectable ? 'button' : undefined}
      accessibilityState={{ selected: isActive, disabled: !isSelectable }}
      accessibilityLabel={`${c.name}, level ${c.level}${isActive ? ', active' : ''}`}
      disabled={!isSelectable}
      onPress={open}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: palette.surface, borderColor: isActive ? palette.accent : palette.border },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.cardHead}>
        <CharacterCrest icon={c.icon} name={c.name} />
        <View style={styles.cardTitle}>
          <Text style={[styles.cardName, { color: palette.text }]} numberOfLines={1}>
            {c.name}
          </Text>
          <Text style={{ color: palette.textDim }}>{`Level ${c.level}`}</Text>
        </View>
        {isActive ? (
          <Text style={[styles.badge, { color: palette.onAccent, backgroundColor: palette.accent }]}>Active</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Options for ${c.name}`}
          hitSlop={10}
          onPress={onMenu}
          style={styles.menuButton}
        >
          <Text style={[styles.menuDots, { color: palette.textDim }]}>⋯</Text>
        </Pressable>
      </View>
      <CardFact label="Class" value={describeCharacterClasses(c) || '—'} />
      <CardFact label="Species" value={c.race || '—'} />
      <Text style={[styles.footer, { color: palette.textDim }]}>{getRosterCardFooter(slot)}</Text>
    </Pressable>
  );
}

function CardFact({ label, value }: { label: string; value: string }) {
  const palette = usePalette();
  return (
    <View style={styles.fact}>
      <Text style={[styles.factKey, { color: palette.textDim }]}>{label}</Text>
      <Text style={[styles.factValue, { color: palette.text }]}>{value}</Text>
    </View>
  );
}

// A first visit: a greeting and a way in for a player or a GM, where the roster's only card would be the placeholder.
function Welcome({ onStartCampaign }: { onStartCampaign: () => void }) {
  const palette = usePalette();
  return (
    <View style={styles.block}>
      <Text style={[styles.heading, { color: palette.accent }]} accessibilityRole="header">
        Hey, you, you’re finally awake
      </Text>
      <Text style={[styles.body, { color: palette.text }]}>
        Woah there traveler! Welcome to your very own Bag of Holding for all things TTRPG-related! This is a place for
        game masters and players to keep their character’s inventory, character sheet, and spells in one place. It is
        designed with D&D 5.5e in mind, but is completely customizable to whatever your use case might be. Let’s get you
        started… are you a player or a game master?
      </Text>
      <FormButton
        label="I’m a player (create a character)"
        variant="primary"
        onPress={() => openCharacterSetup(null)}
      />
      <FormButton label="I’m a game master (create a campaign)" variant="primary" onPress={onStartCampaign} />
    </View>
  );
}

// The home route.
export default function HomeScreen() {
  const palette = usePalette();
  const state = useAppStore();
  const [menuSlot, setMenuSlot] = useState<CharacterSlot | null>(null);
  const [isCreatingCampaign, setIsCreatingCampaign] = useState(false);
  const ids = DEFAULT_ITEM_CATALOGUE.ids;
  const isWelcome = state.isLoaded && isWelcomeVisit(state, ids);
  const slots = state.isLoaded ? getRosterCardSlots(state, ids) : [];
  const isSelectable = canSelectCharacter(state);

  const deleteFromMenu = async (slot: CharacterSlot) => {
    setMenuSlot(null);
    if (await confirmAction(getDeleteCharacterMessage(slot), 'Delete')) deleteRosterCharacter(slot.character.id);
  };
  const editFromMenu = (slot: CharacterSlot) => {
    setMenuSlot(null);
    openCharacterSetup(slot.character.id);
  };

  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.page, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            Bag of Holding
          </Text>
          <AccountSummary />
          {state.isLoaded ? null : <FormMessage text="Loading your characters…" />}
          {isWelcome ? (
            <Welcome
              onStartCampaign={() =>
                requireAccount('Running a campaign needs an account.', () => setIsCreatingCampaign(true))
              }
            />
          ) : null}
          {/* Shown offline too: its buttons say what is missing instead of vanishing. */}
          {state.isLoaded ? <CampaignSection /> : null}
          {state.isLoaded && !isWelcome ? (
            <View style={styles.block}>
              <View style={styles.rosterHead}>
                <Text style={[styles.heading, { color: palette.accent }]} accessibilityRole="header">
                  Your Characters
                </Text>
                <SmallButton label="+ New Character" isPrimary onPress={() => openCharacterSetup(null)} />
              </View>
              {isSelectable ? null : (
                <FormMessage text="You are running a campaign as Game Master, so no character of yours is in play. Your roster is still yours to edit." />
              )}
              {slots.length ? null : <FormMessage text="No characters yet. Create one to get started." />}
              <View style={styles.cards}>
                {slots.map(slot => (
                  <RosterCard
                    key={slot.character.id}
                    slot={slot}
                    isActive={slot.character.id === state.activeCharacterId}
                    isSelectable={isSelectable}
                    onMenu={() => setMenuSlot(slot)}
                  />
                ))}
              </View>
            </View>
          ) : null}
          {state.isLoaded ? <HomebrewSection /> : null}
        </View>
      </ScrollView>

      {isCreatingCampaign ? <CreateCampaignCard onClose={() => setIsCreatingCampaign(false)} /> : null}
      <ModalCard
        isVisible={menuSlot !== null}
        title={menuSlot?.character.name ?? ''}
        onClose={() => setMenuSlot(null)}
        footer={<SmallButton label="Cancel" onPress={() => setMenuSlot(null)} />}
      >
        <FormButton label="Edit" onPress={() => menuSlot && editFromMenu(menuSlot)} />
        <FormButton label="Delete" variant="danger" onPress={() => menuSlot && void deleteFromMenu(menuSlot)} />
      </ModalCard>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center', padding: 12 },
  page: { width: '100%', maxWidth: 960, padding: 18, borderWidth: 1, borderRadius: 6, gap: 16 },
  title: { fontSize: 26, fontWeight: '700' },
  account: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  accountText: { flexShrink: 1, gap: 2 },
  block: { gap: 12 },
  heading: { fontSize: 20, fontWeight: '700' },
  body: { fontSize: 15, lineHeight: 22 },
  rosterHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { flexGrow: 1, flexBasis: 280, maxWidth: 460, borderWidth: 1, borderRadius: 8, padding: 12, gap: 6 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { flex: 1 },
  cardName: { fontSize: 17, fontWeight: '700' },
  badge: {
    fontSize: 12,
    fontWeight: '700',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  menuButton: { paddingHorizontal: 6 },
  menuDots: { fontSize: 22, fontWeight: '700' },
  fact: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  factKey: { fontSize: 13 },
  factValue: { fontSize: 14, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  footer: { fontSize: 12, marginTop: 4 },
  pressed: { opacity: 0.75 },
});
