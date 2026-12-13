// ─── spells-view.tsx ───
// The character's Spells page: slots and the spells they cast (Your Spells), with
// the list of everything their classes reach sliding out from the right edge to
// pick from (the spell list). Ported from the root spells.js. A cast spends a
// slot here; posting it to the party chat arrives with stage 6. Holding a spell
// opens the cast wheel, one option per slot level it could spend.
import { useEffect, useState } from 'react';
import { BackHandler, Pressable, SectionList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import type { CharacterMeta } from '@/core/character.ts';
import { getClassEntries } from '@/core/character.ts';
import type { GameData, SpellDef } from '@/core/game-data.ts';
import {
  getCastLevelText,
  getCastOptions,
  getCharacterSpellSlots,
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

import { getWheelAccessibilityProps, HoldWheel, type WheelOption } from './selection-wheel';
import { SheetNote, SheetSection, SmallButton, TextBox } from './sheet-controls';
import { SpellCard, SpellPickRow } from './spell-card';
import { SpellbookFilters } from './spellbook-filters';

const LIST_DOCK_MIN_WIDTH = 960; // px of screen from which the spell list sits beside Your Spells
const LIST_MAX_WIDTH = 440; // px
const LIST_MIN_WIDTH = 280; // px
const LIST_SCREEN_SHARE = 0.82; // of a narrow screen; the rest keeps Your Spells in view
const LIST_SLIDE_MS = 220;
const HANDLE_WIDTH = 30; // px, the edge tab that opens and closes the list

type SpellsViewProps = { character: CharacterMeta; data: GameData; isReadOnly: boolean; lookUpRefName: RefNameLookup };

// The Spells page: Your Spells, and the spell list behind the tab on its right edge.
export function SpellsView(props: SpellsViewProps) {
  const { character, data, isReadOnly } = props;
  const [isListOpen, setListOpen] = useState(false);
  const shortfallText = isReadOnly ? '' : getSpellShortfallText(getSpellChoiceShortfall(character, data));
  const rows = getSpellbookClassRows(character, data);
  const hasCasterClass = getSpellcastingEntries(character, data).length > 0;
  const shared = { ...props, rows, hasCasterClass, shortfallText };
  return (
    <View style={styles.page}>
      <KnownSpells {...shared} />
      <SpellListDrawer {...shared} isOpen={isListOpen} onToggle={() => setListOpen(!isListOpen)} />
    </View>
  );
}

type PaneProps = SpellsViewProps & { rows: SpellbookClassRow[]; hasCasterClass: boolean; shortfallText: string };

// ─── THE SPELL LIST DRAWER ───

type SpellListDrawerProps = PaneProps & { isOpen: boolean; onToggle: () => void };

// The spell list behind a tab on the right edge. A wide screen docks it beside
// Your Spells; a narrow one slides it over most of them, leaving a strip in view
// so a pick can be seen landing.
function SpellListDrawer({ isOpen, onToggle, ...paneProps }: SpellListDrawerProps) {
  const palette = usePalette();
  const screen = useWindowDimensions();
  const isDocked = screen.width >= LIST_DOCK_MIN_WIDTH;
  const listWidth = isDocked
    ? LIST_MAX_WIDTH
    : Math.round(Math.min(LIST_MAX_WIDTH, Math.max(LIST_MIN_WIDTH, screen.width * LIST_SCREEN_SHARE)));
  // Mounted on first open and kept, so a long list isn't rebuilt on every slide.
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);

  const progress = useSharedValue(isOpen ? 1 : 0);
  useEffect(() => {
    progress.set(withTiming(isOpen ? 1 : 0, { duration: LIST_SLIDE_MS }));
  }, [isOpen, progress]);
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.get()) * listWidth }] }));

  // Android's back button closes the list before it leaves the page.
  useEffect(() => {
    if (!isOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onToggle();
      return true;
    });
    return () => subscription.remove();
  }, [isOpen, onToggle]);

  const handle = <ListHandle isOpen={isOpen} hasPending={!!paneProps.shortfallText} onPress={onToggle} />;
  const panel = hasOpened ? (
    <View
      style={[styles.listPanel, { width: listWidth, backgroundColor: palette.panel, borderLeftColor: palette.border2 }]}
      accessibilityElementsHidden={!isOpen}
      importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isOpen ? 'auto' : 'none'}
    >
      <SpellPicker {...paneProps} />
    </View>
  ) : null;

  if (isDocked) {
    return (
      <View style={styles.dockedDrawer}>
        {handle}
        {isOpen ? panel : null}
      </View>
    );
  }
  return (
    <Animated.View
      style={[styles.slidingDrawer, { width: listWidth + HANDLE_WIDTH, right: 0 }, slideStyle]}
      pointerEvents="box-none"
    >
      {handle}
      {panel}
    </Animated.View>
  );
}

type ListHandleProps = { isOpen: boolean; hasPending: boolean; onPress: () => void };

// The edge tab: an arrow pointing the way the list will move, and a dot while spells wait to be picked.
function ListHandle({ isOpen, hasPending, onPress }: ListHandleProps) {
  const palette = usePalette();
  return (
    <View style={styles.handleColumn} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? 'Hide the spell list' : 'Show the spell list'}
        accessibilityHint={hasPending && !isOpen ? 'You have spells to pick' : undefined}
        accessibilityState={{ expanded: isOpen }}
        hitSlop={{ top: 12, bottom: 12, left: 12 }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.handle,
          { backgroundColor: palette.panel, borderColor: palette.border2, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Text style={[styles.handleArrow, { color: palette.accent }]}>{isOpen ? '›' : '‹'}</Text>
        {hasPending ? <View style={[styles.handleDot, { backgroundColor: palette.pending }]} /> : null}
      </Pressable>
    </View>
  );
}

// ─── YOUR SPELLS ───

function KnownSpells(props: PaneProps) {
  const { character, data, isReadOnly, lookUpRefName, rows, hasCasterClass, shortfallText } = props;
  const palette = usePalette();
  const [notice, setNotice] = useState<{ text: string; isCast: boolean } | null>(null);
  const granted = getGrantedSpells(character, data);
  const available = hasCasterClass ? getAvailableSpells(data, rows) : [];
  const chosen = getChosenSpells(character, available, granted);
  const cast = (spell: SpellDef, option: CastOption | null) => setNotice(castSpell(spell, option));
  const castProps = { character, data, isReadOnly, lookUpRefName, onCast: cast };

  let emptyNote = '';
  if (!hasCasterClass) emptyNote = granted.length ? '' : getNoCasterNote(getClassEntries(character).map(e => e.name));
  else if (!available.length) emptyNote = granted.length ? '' : 'No spells known at this level yet.';
  else if (!chosen.length && !granted.length) emptyNote = 'Nothing picked yet. Open the spell list at the right edge.';

  return (
    // Gesture handler's scroll view, so a held spell's cast wheel stops it scrolling.
    <ScrollView style={styles.knownPane} contentContainerStyle={styles.scroll}>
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
        {shortfallText ? (
          <SheetNote text={`${shortfallText} Pick them from the spell list at the right edge.`} />
        ) : null}
        {emptyNote ? <SheetNote text={emptyNote} /> : null}
        {granted.length ? (
          <SheetSection title="Granted">
            {granted.map(({ spell, label }) => (
              <CastableSpell key={spell.id} {...castProps} spell={spell} note={`From ${label}`} />
            ))}
          </SheetSection>
        ) : null}
        {chosen.length ? (
          <SheetSection title={granted.length ? 'Chosen' : 'Spells'}>
            {chosen.map((spell, i) => (
              <View key={spell.id} style={styles.column}>
                {i === 0 || chosen[i - 1].level !== spell.level ? <LevelHeading level={spell.level} /> : null}
                <CastableSpell {...castProps} spell={spell} />
              </View>
            ))}
          </SheetSection>
        ) : null}
      </View>
    </ScrollView>
  );
}

type CastWheelOption = WheelOption & { cast: CastOption | null };

// The cast wheel's options: one per slot the spell could spend, spent ones greyed;
// a cantrip's lone option spends nothing.
function getCastWheelOptions(spell: SpellDef, options: CastOption[]): CastWheelOption[] {
  if (spell.level === 0) {
    return [{ key: 'cantrip', label: 'Cast', sublabel: 'Cantrip', caption: `Cast ${spell.name}`, cast: null }];
  }
  return options.map(option => {
    const levelText = getCastLevelText(option.level, spell.level, option.pool === 'pact');
    return {
      key: `${option.pool}-${option.level}`,
      label: getSpellLevelLabel(option.level).replace(' Level', ''),
      sublabel: option.pool === 'pact' ? `Pact · ${option.left}` : `${option.left} left`,
      caption: option.left > 0 ? `Cast at ${levelText}` : `${levelText}: none left`,
      isDisabled: option.left <= 0,
      isDashed: option.pool === 'pact',
      cast: option,
    };
  });
}

type CastableSpellProps = {
  spell: SpellDef;
  note?: string;
  character: CharacterMeta;
  data: GameData;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
  onCast: (spell: SpellDef, option: CastOption | null) => void;
};

// A spell card that casts: hold it for the wheel of slot levels, drag to one and let go.
function CastableSpell({ spell, note, character, data, isReadOnly, lookUpRefName, onCast }: CastableSpellProps) {
  const palette = usePalette();
  const wheelOptions = getCastWheelOptions(spell, getCastOptions(character, data, spell));
  const isOutOfSlots = wheelOptions.every(option => option.isDisabled);
  const select = (option: CastWheelOption) => onCast(spell, option.cast);
  const card = (
    <SpellCard
      spell={spell}
      note={note}
      lookUpRefName={lookUpRefName}
      isDimmed={!isReadOnly && isOutOfSlots}
      actions={
        isReadOnly ? null : (
          <Text style={[styles.castHint, { color: isOutOfSlots ? palette.danger : palette.textDim }]}>
            {isOutOfSlots ? 'No slots left' : 'Hold to cast'}
          </Text>
        )
      }
      {...(isReadOnly ? null : getWheelAccessibilityProps(wheelOptions, select))}
    />
  );
  if (isReadOnly) return card;
  return (
    <HoldWheel options={wheelOptions} onSelect={select} cancelCaption="Let go here to cancel">
      {card}
    </HoldWheel>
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

// ─── THE SPELL LIST ───

type PickItem = { spell: SpellDef; meta: string; isOutside: boolean; isNewLevel: boolean };

// The pool in sections, then (while searching) matches outside the filters, greyed but pickable.
function SpellPicker({ character, data, isReadOnly, lookUpRefName, rows, hasCasterClass, shortfallText }: PaneProps) {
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
    <View style={styles.listColumn}>
      <View style={[styles.pickerHead, { borderBottomColor: palette.border }]}>
        <Text style={[styles.pickerTitle, { color: palette.accent }]} accessibilityRole="header">
          Spell list
        </Text>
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
  page: { flex: 1, flexDirection: 'row' },
  knownPane: { flex: 1 },
  // The right padding keeps the cards clear of the list's edge tab.
  scroll: { alignItems: 'center', padding: 12, paddingRight: 12 + HANDLE_WIDTH },
  listColumn: { flex: 1 },
  castHint: { fontSize: 12, fontStyle: 'italic' },
  dockedDrawer: { flexDirection: 'row' },
  slidingDrawer: { position: 'absolute', top: 0, bottom: 0, flexDirection: 'row' },
  listPanel: { borderLeftWidth: 1 },
  handleColumn: { width: HANDLE_WIDTH, justifyContent: 'center' },
  handle: {
    width: HANDLE_WIDTH,
    height: 64,
    borderWidth: 1,
    borderRightWidth: 0,
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleArrow: { fontSize: 26, fontWeight: '700', lineHeight: 30 },
  handleDot: { position: 'absolute', top: 6, right: 6, width: 8, height: 8, borderRadius: 4 },
  pickerTitle: { fontSize: 17, fontWeight: '700' },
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
