// ─── character/[id].tsx ───
// One character's sheet. Opening the route makes that character the live one;
// an id not in the roster shows the not-found page, and because the screen
// follows the store, a cloud save that brings the character in shows the sheet.
// The Inventory, Sheet and Spells pages switch under the header.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CharacterCrest } from '@/components/character-crest';
import { FeatPicker } from '@/components/feat-picker';
import type { FeatPickerScope } from '@/components/feature-card';
import { ClassFeaturesSection, FeatsSection, SpeciesTraitsSection } from '@/components/feature-sections';
import { FormButton, FormMessage } from '@/components/form-controls';
import { InventoryView } from '@/components/inventory-view';
import { RestPanel } from '@/components/rest-panel';
import { ChoiceChip, SmallButton } from '@/components/sheet-controls';
import {
  AbilitiesSection,
  CombatSection,
  DeathSavesSection,
  IdentitySection,
  ProficienciesSection,
  WritingSection,
} from '@/components/sheet-sections';
import { SpellsView } from '@/components/spells-view';
import { StatusSection } from '@/components/status-section';
import { isSheetReadOnly } from '@/core/app-state.ts';
import type { CharacterMeta } from '@/core/character.ts';
import { getEffectiveAbilityScore } from '@/core/effects.ts';
import { getPendingChoices, type PendingChoice } from '@/core/feature-choices.ts';
import { getEncumbranceLevel } from '@/core/inventory-grid.ts';
import { canSelectCharacter } from '@/core/roster.ts';
import { isSpellSheetEnabled } from '@/core/spell-slots.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { useAppStore, type CharacterView } from '@/state/app-store';
import { switchActiveCharacter } from '@/state/character-edits';
import { getGameData, getItemTemplates, getRefIndex } from '@/state/game-data';
import { setCharacterView } from '@/state/spellbook-edits';
import { usePalette } from '@/theme/palette';

// Back to the roster, replacing this entry when the sheet was opened straight from an address.
function goHome(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The character route, keyed by character id.
export default function CharacterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isLoaded = useAppStore(state => state.isLoaded);
  const isInRoster = useAppStore(state => !!state.characters[id]);
  const activeCharacterId = useAppStore(state => state.activeCharacterId);
  const isSelectable = useAppStore(state => canSelectCharacter(state));

  // Brings this character into play; reruns when a pulled save adds it to the roster.
  useEffect(() => {
    if (isLoaded && isInRoster && isSelectable && activeCharacterId !== id) switchActiveCharacter(id);
  }, [isLoaded, isInRoster, isSelectable, activeCharacterId, id]);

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
  if (activeCharacterId !== id) return <SheetMessage title="Loading…" />;
  return <CharacterSheet />;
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

// ─── THE SHEET ───

function CharacterSheet() {
  const palette = usePalette();
  const state = useAppStore();
  const [featScope, setFeatScope] = useState<FeatPickerScope | null>(null);
  const character = state.character;
  const data = getGameData();
  const refIndex = getRefIndex(state.db);
  const lookUpRefName: RefNameLookup = (kind, refId) => refIndex.resolveRef(kind, refId)?.name ?? null;
  const isReadOnly = isSheetReadOnly(state);
  const pending = getPendingChoices(character, data);
  const pendingKeys = new Set(pending.flatMap(p => (p.kind === 'feature' ? [p.key] : [])));
  const encumbranceLevel = getEncumbranceLevel(
    state.instances,
    getItemTemplates(state.db),
    getEffectiveAbilityScore(character, data, 'str'),
  );
  const shared = { character, data, isReadOnly };
  const featureProps = { ...shared, lookUpRefName, pendingKeys, onPickFeat: setFeatScope };
  const hasSpells = isSpellSheetEnabled(character);
  const view = !hasSpells && state.characterView === 'spells' ? 'sheet' : state.characterView;

  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <SheetHeader character={character} isReadOnly={isReadOnly} />
      <ViewSwitcher view={view} hasSpells={hasSpells} hasPendingSpells={pending.some(p => p.kind === 'spells')} />
      {view === 'inventory' ? <InventoryView {...shared} lookUpRefName={lookUpRefName} /> : null}
      {view === 'spells' ? <SpellsView {...shared} lookUpRefName={lookUpRefName} /> : null}
      {view === 'sheet' ? (
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.sheet}>
            <PendingBanner pending={pending} />
            <IdentitySection character={character} isReadOnly={isReadOnly} />
            <AbilitiesSection {...shared} />
            <CombatSection {...shared} />
            <DeathSavesSection character={character} isReadOnly={isReadOnly} />
            <StatusSection {...shared} encumbranceLevel={encumbranceLevel} lookUpRefName={lookUpRefName} />
            {isReadOnly ? null : <RestPanel character={character} data={data} />}
            <ClassFeaturesSection {...featureProps} />
            <SpeciesTraitsSection {...featureProps} />
            <FeatsSection {...featureProps} />
            <ProficienciesSection {...shared} lookUpRefName={lookUpRefName} />
            <WritingSection {...shared} title="Backstory" path="backstory" lookUpRefName={lookUpRefName} />
            <WritingSection {...shared} title="Appearance" path="appearance" lookUpRefName={lookUpRefName} />
          </View>
        </ScrollView>
      ) : null}
      <FeatPicker
        scope={featScope}
        character={character}
        data={data}
        lookUpRefName={lookUpRefName}
        onClose={() => setFeatScope(null)}
      />
    </SafeAreaView>
  );
}

type ViewSwitcherProps = { view: CharacterView; hasSpells: boolean; hasPendingSpells: boolean };

// Inventory | Sheet | Spells under the header; Spells only while the spellbook is on.
function ViewSwitcher({ view, hasSpells, hasPendingSpells }: ViewSwitcherProps) {
  const palette = usePalette();
  return (
    <View
      style={[styles.switcher, { backgroundColor: palette.panel, borderBottomColor: palette.border }]}
      accessibilityRole="tablist"
    >
      <ChoiceChip label="Inventory" isSelected={view === 'inventory'} onPress={() => setCharacterView('inventory')} />
      <ChoiceChip label="Sheet" isSelected={view === 'sheet'} onPress={() => setCharacterView('sheet')} />
      {hasSpells ? (
        <ChoiceChip
          label={hasPendingSpells ? 'Spells •' : 'Spells'}
          hint={hasPendingSpells ? 'You have spells to pick' : undefined}
          isSelected={view === 'spells'}
          onPress={() => setCharacterView('spells')}
        />
      ) : null}
    </View>
  );
}

function SheetHeader({ character, isReadOnly }: { character: CharacterMeta; isReadOnly: boolean }) {
  const palette = usePalette();
  return (
    <View style={[styles.header, { backgroundColor: palette.panel, borderBottomColor: palette.border2 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to your characters" hitSlop={10} onPress={goHome}>
        <Text style={[styles.back, { color: palette.accent }]}>‹</Text>
      </Pressable>
      <CharacterCrest icon={character.icon} name={character.name} size={36} />
      <Text style={[styles.name, { color: palette.text }]} numberOfLines={1} accessibilityRole="header">
        {character.name}
      </Text>
      {isReadOnly ? null : (
        <SmallButton
          label="Setup"
          hint="Opens Character Setup"
          onPress={() => router.push({ pathname: '/character-setup', params: { id: character.id } })}
        />
      )}
    </View>
  );
}

// What the character has reached and not chosen; the cards that ask are outlined.
function getPendingLines(pending: PendingChoice[]): string[] {
  const lines: string[] = [];
  const features = pending.filter(p => p.kind === 'feature').length;
  if (pending.some(p => p.kind === 'subclass')) lines.push('Choose a subclass in Character Setup.');
  if (features) lines.push(features === 1 ? '1 feature needs a choice.' : `${features} features need a choice.`);
  if (pending.some(p => p.kind === 'spells')) lines.push('You have spells to pick under Spells.');
  return lines;
}

function PendingBanner({ pending }: { pending: PendingChoice[] }) {
  const palette = usePalette();
  const lines = getPendingLines(pending);
  if (!lines.length) return null;
  return (
    <View
      style={[styles.banner, { borderColor: palette.pending, backgroundColor: palette.surface }]}
      accessibilityRole="alert"
    >
      {lines.map(line => (
        <Text key={line} style={{ color: palette.text }}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  panel: { width: '100%', maxWidth: 480, padding: 24, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  back: { fontSize: 30, fontWeight: '700', paddingHorizontal: 4 },
  name: { flex: 1, fontSize: 19, fontWeight: '700' },
  scroll: { alignItems: 'center', padding: 12 },
  sheet: { width: '100%', maxWidth: 760, gap: 12 },
  switcher: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  banner: { borderWidth: 2, borderRadius: 6, padding: 10, gap: 4 },
});
