// ─── spells-view.tsx ───
// The character's Spells page: slots and the spells they cast (Your Spells), and
// the picker of everything their classes reach (Pick Spells). Ported from the
// root spells.js. A cast spends a slot here; posting it to the party chat arrives
// with stage 6. Hold-to-upcast becomes an Upcast button, which a thumb can find.
import { useState } from 'react';
import { ScrollView, SectionList, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { getClassEntries } from '@/core/character.ts';
import type { GameData, SpellDef } from '@/core/game-data.ts';
import {
  getCastLevelText,
  getCastOptions,
  getCharacterSpellSlots,
  getDefaultCastOption,
  getMulticlassCasterLevel,
  getPactMagicSlots,
  getSpellChoiceShortfall,
  getSpellcastingEntries,
  getSpellLevelLabel,
  getSpellShortfallText,
  getSpellSlotsLeft,
  isSpellKnown,
  type CastOption,
  type SlotPool,
} from '@/core/spell-slots.ts';
import {
  areSpellbookFiltersDefault,
  doesSpellPassFilters,
  getAvailableSpells,
  getChosenSpells,
  getGrantedSpells,
  getNoCasterNote,
  getOutsideSpellMeta,
  getSpellbookClassRows,
  getSpellbookSections,
  getSpellPickerMeta,
  type SpellbookClassRow,
} from '@/core/spellbook.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { useAppStore } from '@/state/app-store';
import { castSpell, setSlotsLeft, toggleSpellKnown } from '@/state/spellbook-edits';
import { usePalette } from '@/theme/palette';

import { ChoiceChip, ModalCard, SheetNote, SheetSection, SmallButton, TextBox } from './sheet-controls';
import { SpellCard, SpellPickRow } from './spell-card';
import { SpellbookFilters } from './spellbook-filters';

type SpellsViewProps = { character: CharacterMeta; data: GameData; isReadOnly: boolean; lookUpRefName: RefNameLookup };

// The Spells page, with its two tabs.
export function SpellsView(props: SpellsViewProps) {
  const { character, data, isReadOnly } = props;
  const [tab, setTab] = useState<'known' | 'pick'>('known');
  const shortfallText = isReadOnly ? '' : getSpellShortfallText(getSpellChoiceShortfall(character, data));
  const rows = getSpellbookClassRows(character, data);
  const hasCasterClass = getSpellcastingEntries(character, data).length > 0;
  return (
    <View style={styles.page}>
      <View style={styles.tabs} accessibilityRole="tablist">
        <ChoiceChip label="Your spells" isSelected={tab === 'known'} onPress={() => setTab('known')} />
        <ChoiceChip
          label={shortfallText ? 'Pick spells •' : 'Pick spells'}
          hint={shortfallText || undefined}
          isSelected={tab === 'pick'}
          onPress={() => setTab('pick')}
        />
      </View>
      {tab === 'known' ? (
        <KnownSpells {...props} rows={rows} hasCasterClass={hasCasterClass} shortfallText={shortfallText} />
      ) : (
        <SpellPicker {...props} rows={rows} hasCasterClass={hasCasterClass} shortfallText={shortfallText} />
      )}
    </View>
  );
}

type TabProps = SpellsViewProps & { rows: SpellbookClassRow[]; hasCasterClass: boolean; shortfallText: string };

// ─── YOUR SPELLS ───

function KnownSpells(props: TabProps) {
  const { character, data, isReadOnly, lookUpRefName, rows, hasCasterClass, shortfallText } = props;
  const palette = usePalette();
  const [notice, setNotice] = useState<{ text: string; isCast: boolean } | null>(null);
  const [upcastSpell, setUpcastSpell] = useState<SpellDef | null>(null);
  const granted = getGrantedSpells(character, data);
  const available = hasCasterClass ? getAvailableSpells(data, rows) : [];
  const chosen = getChosenSpells(character, available, granted);
  const cast = (spell: SpellDef, option: CastOption | null) => {
    setNotice(castSpell(spell, option));
    setUpcastSpell(null);
  };
  const castProps = { character, data, isReadOnly, onCast: cast, onUpcast: setUpcastSpell };

  let emptyNote = '';
  if (!hasCasterClass) emptyNote = granted.length ? '' : getNoCasterNote(getClassEntries(character).map(e => e.name));
  else if (!available.length) emptyNote = granted.length ? '' : 'No spells known at this level yet.';
  else if (!chosen.length && !granted.length) emptyNote = 'Nothing picked yet. Choose some under Pick spells.';

  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.column}>
        {notice ? (
          <Text
            accessibilityLiveRegion="polite"
            style={[
              styles.notice,
              { color: notice.isCast ? palette.text : palette.danger, borderColor: palette.border2 },
            ]}
          >
            {notice.text}
          </Text>
        ) : null}
        <SlotsSection character={character} data={data} isReadOnly={isReadOnly} hasCasterClass={hasCasterClass} />
        {shortfallText ? <SheetNote text={`${shortfallText} Pick them under Pick spells.`} /> : null}
        {emptyNote ? <SheetNote text={emptyNote} /> : null}
        {granted.length ? (
          <SheetSection title="Granted">
            {granted.map(({ spell, label }) => (
              <CastableSpell
                key={spell.id}
                {...castProps}
                spell={spell}
                note={`From ${label}`}
                lookUpRefName={lookUpRefName}
              />
            ))}
          </SheetSection>
        ) : null}
        {chosen.length ? (
          <SheetSection title={granted.length ? 'Chosen' : 'Spells'}>
            {chosen.map((spell, i) => (
              <View key={spell.id} style={styles.column}>
                {i === 0 || chosen[i - 1].level !== spell.level ? <LevelHeading level={spell.level} /> : null}
                <CastableSpell {...castProps} spell={spell} lookUpRefName={lookUpRefName} />
              </View>
            ))}
          </SheetSection>
        ) : null}
      </View>
      <UpcastPicker
        spell={upcastSpell}
        character={character}
        data={data}
        onCast={cast}
        onClose={() => setUpcastSpell(null)}
      />
    </ScrollView>
  );
}

type CastableSpellProps = {
  spell: SpellDef;
  note?: string;
  character: CharacterMeta;
  data: GameData;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
  onCast: (spell: SpellDef, option: CastOption | null) => void;
  onUpcast: (spell: SpellDef) => void;
};

// A spell card with Cast, which spends the cheapest slot left, and Upcast when there's a choice.
function CastableSpell({
  spell,
  note,
  character,
  data,
  isReadOnly,
  lookUpRefName,
  onCast,
  onUpcast,
}: CastableSpellProps) {
  const options = getCastOptions(character, data, spell);
  const pick = getDefaultCastOption(options);
  const isOutOfSlots = spell.level > 0 && !pick;
  const actions = isReadOnly ? null : (
    <>
      <SmallButton
        label={isOutOfSlots ? 'No slots left' : 'Cast'}
        isPrimary
        isDisabled={isOutOfSlots}
        hint={pick ? `Spends a ${getCastLevelText(pick.level, spell.level, pick.pool === 'pact')} slot` : undefined}
        onPress={() => onCast(spell, pick)}
      />
      {options.length > 1 ? (
        <SmallButton label="Upcast…" hint="Choose which slot to spend" onPress={() => onUpcast(spell)} />
      ) : null}
    </>
  );
  return <SpellCard spell={spell} note={note} lookUpRefName={lookUpRefName} actions={actions} />;
}

type UpcastPickerProps = {
  spell: SpellDef | null;
  character: CharacterMeta;
  data: GameData;
  onCast: (spell: SpellDef, option: CastOption) => void;
  onClose: () => void;
};

// Every slot the spell could be cast with, spent ones greyed.
function UpcastPicker({ spell, character, data, onCast, onClose }: UpcastPickerProps) {
  const options = spell ? getCastOptions(character, data, spell) : [];
  return (
    <ModalCard
      isVisible={spell !== null}
      title={spell ? `Cast ${spell.name}` : ''}
      onClose={onClose}
      footer={<SmallButton label="Cancel" onPress={onClose} />}
    >
      {spell
        ? options.map(option => (
            <SmallButton
              key={`${option.pool}-${option.level}`}
              label={`${getCastLevelText(option.level, spell.level, option.pool === 'pact')} · ${option.left} of ${option.total} left`}
              isDisabled={option.left <= 0}
              onPress={() => onCast(spell, option)}
            />
          ))
        : null}
    </ModalCard>
  );
}

function LevelHeading({ level }: { level: number }) {
  const palette = usePalette();
  return (
    <Text style={[styles.levelHeading, { color: palette.accent }]} accessibilityRole="header">
      {getSpellLevelLabel(level)}
    </Text>
  );
}

// ─── SLOTS ───

type SlotsSectionProps = { character: CharacterMeta; data: GameData; isReadOnly: boolean; hasCasterClass: boolean };

// The blended slot pool, then Pact Magic on its own, as tiles of pips.
function SlotsSection({ character, data, isReadOnly, hasCasterClass }: SlotsSectionProps) {
  // Slots come from the raw class list: a third-caster subclass adds slots with no spell list.
  const totals = getCharacterSpellSlots(character, data);
  const pact = getPactMagicSlots(character, data) ?? [];
  const hasTotals = totals.some(n => n > 0);
  const hasPact = pact.some(n => n > 0);
  const casterLevel = getMulticlassCasterLevel(data, getClassEntries(character));
  if (!hasTotals && !hasPact) {
    return hasCasterClass || casterLevel > 0 ? <SheetNote text="No spell slots yet: cantrips only." /> : null;
  }
  const tiles = (counts: number[], pool: SlotPool) =>
    counts.map((total, i) =>
      total > 0 ? (
        <SlotTile
          key={`${pool}-${i}`}
          character={character}
          pool={pool}
          level={i + 1}
          total={total}
          isReadOnly={isReadOnly}
        />
      ) : null,
    );
  return (
    <SheetSection title="Spell Slots">
      {hasTotals ? <View style={styles.tiles}>{tiles(totals, 'slots')}</View> : null}
      {hasPact ? (
        <>
          {hasTotals ? <LevelHeadingText text="Pact Magic" /> : null}
          <View style={styles.tiles}>{tiles(pact, 'pact')}</View>
        </>
      ) : null}
    </SheetSection>
  );
}

function LevelHeadingText({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.levelHeading, { color: palette.accent }]}>{text}</Text>;
}

type SlotTileProps = { character: CharacterMeta; pool: SlotPool; level: number; total: number; isReadOnly: boolean };

// One level's slots. Tapping a full pip spends it and every one above; an empty pip refills up to it.
function SlotTile({ character, pool, level, total, isReadOnly }: SlotTileProps) {
  const palette = usePalette();
  const left = getSpellSlotsLeft(character, pool, level, total);
  const label = getSpellLevelLabel(level);
  return (
    <View
      style={[styles.tile, { borderColor: palette.border, backgroundColor: palette.surface, opacity: left ? 1 : 0.7 }]}
    >
      <Text style={[styles.tileLabel, { color: palette.textDim }]}>{label}</Text>
      <Text style={[styles.tileCount, { color: palette.text }]}>
        {left}
        <Text style={{ color: palette.textDim, fontSize: 13 }}>{` / ${total}`}</Text>
      </Text>
      <View style={styles.pips}>
        {Array.from({ length: total }, (_, i) => (
          <SmallPip
            key={i}
            isFull={i < left}
            isDisabled={isReadOnly}
            label={`${label} slot ${i + 1}: ${i < left ? 'unspent' : 'spent'}`}
            onPress={() => setSlotsLeft(pool, level, total, i < left ? i : i + 1)}
          />
        ))}
      </View>
    </View>
  );
}

type SmallPipProps = { isFull: boolean; isDisabled: boolean; label: string; onPress: () => void };

function SmallPip({ isFull, isDisabled, label, onPress }: SmallPipProps) {
  const palette = usePalette();
  return (
    <Text
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled }}
      onPress={isDisabled ? undefined : onPress}
      suppressHighlighting
      style={[styles.pip, { color: palette.accent }]}
    >
      {isFull ? '◆' : '◇'}
    </Text>
  );
}

// ─── PICK SPELLS ───

type PickItem = { spell: SpellDef; meta: string; isOutside: boolean; isNewLevel: boolean };

// The pool in sections, then (while searching) matches outside the filters, greyed but pickable.
function SpellPicker({ character, data, isReadOnly, lookUpRefName, rows, hasCasterClass, shortfallText }: TabProps) {
  const palette = usePalette();
  const prefs = useAppStore(state => state.spellbookPrefs);
  const [query, setQuery] = useState('');
  const [isFiltersOpen, setFiltersOpen] = useState(false);
  const available = hasCasterClass ? getAvailableSpells(data, rows) : [];
  const typed = query.trim().toLowerCase();
  const named = typed ? available.filter(s => s.name.toLowerCase().includes(typed)) : available;
  const sections = getSpellbookSections(named, rows, prefs).map(section => ({
    title: section.heading,
    data: section.spells.map((spell, i) => ({
      spell,
      meta: getSpellPickerMeta(spell, rows, prefs),
      isOutside: false,
      isNewLevel: i === 0 || section.spells[i - 1].level !== spell.level,
    })),
  }));
  const outside = typed ? named.filter(s => !doesSpellPassFilters(s, rows, prefs)) : [];
  if (outside.length) {
    sections.push({
      title: 'Outside your filters',
      data: outside.map(spell => ({
        spell,
        meta: getOutsideSpellMeta(spell, rows),
        isOutside: true,
        isNewLevel: false,
      })),
    });
  }

  let emptyNote = '';
  if (!hasCasterClass) emptyNote = getNoCasterNote(getClassEntries(character).map(e => e.name));
  else if (!available.length) emptyNote = 'No spells available at this level yet.';
  else if (!sections.length)
    emptyNote = typed ? `No spell called “${query.trim()}”.` : 'Nothing matches the current filters.';
  else if (sections[0].title === 'Outside your filters') emptyNote = 'Nothing within the current filters.';

  const isFiltered = !areSpellbookFiltersDefault(prefs);
  return (
    <View style={styles.page}>
      <View style={[styles.pickerHead, { borderBottomColor: palette.border }]}>
        <View style={styles.searchRow}>
          <View style={styles.search}>
            <TextBox
              label="Search"
              value={query}
              onChangeText={setQuery}
              placeholder="Spell name"
              autoCorrect={false}
            />
          </View>
          <SmallButton
            label={isFiltered ? 'Filters •' : 'Filters'}
            hint={isFiltered ? 'Some filters are narrowing the list' : undefined}
            onPress={() => setFiltersOpen(true)}
          />
        </View>
        {shortfallText ? <Text style={{ color: palette.pending, fontWeight: '600' }}>{shortfallText}</Text> : null}
        {emptyNote ? <SheetNote text={emptyNote} /> : null}
      </View>
      <SectionList<PickItem, { title: string | null }>
        sections={sections}
        keyExtractor={(item, i) => `${item.spell.id}-${i}`}
        contentContainerStyle={styles.pickList}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) =>
          section.title ? (
            <Text style={[styles.groupHeading, { color: palette.text, borderBottomColor: palette.border2 }]}>
              {section.title}
            </Text>
          ) : null
        }
        renderItem={({ item }) => (
          <View style={styles.pickItem}>
            {item.isNewLevel ? <LevelHeading level={item.spell.level} /> : null}
            <SpellPickRow
              spell={item.spell}
              meta={item.meta}
              isKnown={isSpellKnown(character, item.spell.id)}
              isOutside={item.isOutside}
              isReadOnly={isReadOnly}
              lookUpRefName={lookUpRefName}
              onToggle={() => toggleSpellKnown(item.spell.id)}
            />
          </View>
        )}
      />
      <SpellbookFilters
        isVisible={isFiltersOpen}
        prefs={prefs}
        rows={rows}
        available={available}
        onClose={() => setFiltersOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  tabs: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 10, justifyContent: 'center' },
  scroll: { alignItems: 'center', padding: 12 },
  column: { width: '100%', maxWidth: 760, gap: 10 },
  notice: { borderWidth: 1, borderRadius: 6, padding: 10, fontSize: 15, fontWeight: '600' },
  levelHeading: { fontSize: 14, fontWeight: '700', marginTop: 4 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { borderWidth: 1, borderRadius: 6, padding: 8, alignItems: 'center', gap: 2, minWidth: 96, flexGrow: 1 },
  tileLabel: { fontSize: 12, fontWeight: '600' },
  tileCount: { fontSize: 20, fontWeight: '700' },
  pips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4 },
  pip: { fontSize: 20, paddingHorizontal: 2 },
  pickerHead: { padding: 12, gap: 6, borderBottomWidth: 1, width: '100%', maxWidth: 784, alignSelf: 'center' },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  search: { flex: 1 },
  pickList: { padding: 12, gap: 6, width: '100%', maxWidth: 784, alignSelf: 'center' },
  groupHeading: { fontSize: 16, fontWeight: '700', borderBottomWidth: 1, paddingTop: 10, paddingBottom: 4 },
  pickItem: { gap: 4, marginBottom: 6 },
});
