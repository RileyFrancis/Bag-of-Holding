// ─── character-sheet.tsx ───
// The character on screen, whole: a header, the Inventory | Sheet | Spells switch
// and the page under it. Used by the character route and, at a table, by the
// campaign screen, which may show another member's sheet (read-only for a player).
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { SafeAreaView } from 'react-native-safe-area-context';

import { isSheetReadOnly } from '@/core/app-state.ts';
import type { CharacterMeta } from '@/core/character.ts';
import { getEffectiveAbilityScore } from '@/core/effects.ts';
import { getPendingChoices, type PendingChoice } from '@/core/feature-choices.ts';
import { getEncumbranceLevel } from '@/core/inventory-grid.ts';
import { isSpellSheetEnabled } from '@/core/spell-slots.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { useAppStore, type CharacterView } from '@/state/app-store';
import { getGameData, getItemTemplates, getRefIndex } from '@/state/game-data';
import { setCharacterView } from '@/state/spellbook-edits';
import { usePalette } from '@/theme/palette';

import { CharacterCrest } from './character-crest';
import { DiceButton } from './dice-roller';
import { FeatPicker } from './feat-picker';
import type { FeatPickerScope } from './feature-card';
import { ClassFeaturesSection, FeatsSection, SpeciesTraitsSection } from './feature-sections';
import { InventoryView } from './inventory-view';
import { RestPanel } from './rest-panel';
import { ChoiceChip, SmallButton } from './sheet-controls';
import {
  AbilitiesSection,
  CombatSection,
  DeathSavesSection,
  IdentitySection,
  ProficienciesSection,
  WritingSection,
} from './sheet-sections';
import { SpellsView } from './spells-view';
import { StatusSection } from './status-section';

type CharacterSheetProps = {
  onBack: () => void;
  backLabel: string;
  // Drawn between the header and the page switch (the campaign's tabs, a viewing banner).
  banner?: ReactNode;
};

// The working copy's character, with its header and pages.
export function CharacterSheet({ onBack, backLabel, banner }: CharacterSheetProps) {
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
      <SheetHeader character={character} isReadOnly={isReadOnly} onBack={onBack} backLabel={backLabel} />
      {banner}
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

type SheetHeaderProps = { character: CharacterMeta; isReadOnly: boolean; onBack: () => void; backLabel: string };

function SheetHeader({ character, isReadOnly, onBack, backLabel }: SheetHeaderProps) {
  const palette = usePalette();
  return (
    <View style={[styles.header, { backgroundColor: palette.panel, borderBottomColor: palette.border2 }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={backLabel} hitSlop={10} onPress={onBack}>
        <Text style={[styles.back, { color: palette.accent }]}>‹</Text>
      </Pressable>
      <CharacterCrest icon={character.icon} name={character.name} size={36} />
      <Text style={[styles.name, { color: palette.text }]} numberOfLines={1} accessibilityRole="header">
        {character.name}
      </Text>
      <DiceButton />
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
