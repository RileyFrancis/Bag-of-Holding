// ─── spellbook-filters.tsx ───
// The spell picker's settings: sort mode, class boxes and the facet chips, each
// group saying what it lets through, with Clear and Reset. Ported from the root
// spells.js settings panel. Hiding a class or school never touches `knownSpells`.
import { StyleSheet, Text, View } from 'react-native';

import type { SpellDef } from '@/core/game-data.ts';
import {
  areSpellbookFiltersDefault,
  clearSpellbookClasses,
  createDefaultSpellbookPrefs,
  getFacetOptions,
  isSpellbookClassChecked,
  setFacetChecked,
  setSpellbookClassChecked,
  SPELLBOOK_FACETS,
  SPELLBOOK_SORT_MODES,
  type SpellbookClassRow,
  type SpellbookPrefs,
  type SpellbookSortMode,
} from '@/core/spellbook.ts';
import { setSpellbookPrefs } from '@/state/spellbook-edits';
import { usePalette } from '@/theme/palette';

import { SchoolGlyph } from './school-glyph';
import { ChoiceChip, ModalCard, SmallButton } from './sheet-controls';

const SORT_LABELS: Record<SpellbookSortMode, string> = { class: 'By class', school: 'By school', all: 'One list' };

type SpellbookFiltersProps = {
  isVisible: boolean;
  prefs: SpellbookPrefs;
  rows: SpellbookClassRow[];
  available: SpellDef[];
  onClose: () => void;
};

// The settings dialog.
export function SpellbookFilters({ isVisible, prefs, rows, available, onClose }: SpellbookFiltersProps) {
  const palette = usePalette();
  const checkedClasses = rows.filter(r => isSpellbookClassChecked(prefs, r)).length;
  const ownCount = rows.filter(r => r.isOwn).length;
  return (
    <ModalCard
      isVisible={isVisible}
      title="Spell filters"
      onClose={onClose}
      footer={
        <>
          <SmallButton
            label="Reset filters"
            isDisabled={areSpellbookFiltersDefault(prefs)}
            hint="Unticks every filter; your own classes are checked again"
            onPress={() => setSpellbookPrefs(createDefaultSpellbookPrefs(prefs.sortMode))}
          />
          <SmallButton label="Done" isPrimary onPress={onClose} />
        </>
      }
    >
      <FilterGroup title="Sort" status="">
        {SPELLBOOK_SORT_MODES.map(mode => (
          <ChoiceChip
            key={mode}
            label={SORT_LABELS[mode]}
            isSelected={prefs.sortMode === mode}
            onPress={() => setSpellbookPrefs({ ...prefs, sortMode: mode })}
          />
        ))}
      </FilterGroup>
      {rows.length ? (
        <FilterGroup
          title="Classes"
          status={checkedClasses ? `${checkedClasses} selected` : 'All'}
          onClear={checkedClasses ? () => setSpellbookPrefs(clearSpellbookClasses(prefs, rows)) : undefined}
        >
          {rows.map((row, i) => (
            <View key={row.name} style={styles.chipWithBreak}>
              {/* A gap after the character's own classes sets them apart. */}
              {i === ownCount && ownCount > 0 ? (
                <View style={[styles.break, { backgroundColor: palette.border2 }]} />
              ) : null}
              <ChoiceChip
                label={row.name}
                isSelected={isSpellbookClassChecked(prefs, row)}
                onPress={() =>
                  setSpellbookPrefs(setSpellbookClassChecked(prefs, row, !isSpellbookClassChecked(prefs, row)))
                }
              />
            </View>
          ))}
        </FilterGroup>
      ) : null}
      {SPELLBOOK_FACETS.map(facet => {
        const checked = prefs[facet.key];
        const options = getFacetOptions(facet, available, checked);
        if (!options.length) return null;
        return (
          <FilterGroup
            key={facet.key}
            title={facet.label}
            status={checked.length ? `${checked.length} selected` : 'All'}
            onClear={checked.length ? () => setSpellbookPrefs({ ...prefs, [facet.key]: [] }) : undefined}
          >
            {options.map(tag => (
              <ChoiceChip
                key={tag}
                label={tag}
                hint={facet.titles?.[tag]}
                // A school's tint would clash with the accent fill, so a checked glyph takes the text's ink.
                icon={
                  facet.key === 'schools' ? (
                    <SchoolGlyph school={tag} size={16} color={checked.includes(tag) ? palette.onAccent : undefined} />
                  ) : null
                }
                isSelected={checked.includes(tag)}
                onPress={() => setSpellbookPrefs(setFacetChecked(prefs, facet.key, tag, !checked.includes(tag)))}
              />
            ))}
          </FilterGroup>
        );
      })}
    </ModalCard>
  );
}

type FilterGroupProps = { title: string; status: string; onClear?: () => void; children: React.ReactNode };

// One group: its title, what it lets through ("All" when nothing is checked), Clear, and its chips.
function FilterGroup({ title, status, onClear, children }: FilterGroupProps) {
  const palette = usePalette();
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Text style={[styles.groupTitle, { color: palette.textDim }]}>{title}</Text>
        {status ? (
          <Text style={{ color: status === 'All' ? palette.textDim : palette.accent, fontSize: 12 }}>{status}</Text>
        ) : null}
        {onClear ? <SmallButton label="Clear" onPress={onClear} accessibilityLabel={`Clear ${title}`} /> : null}
      </View>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  groupTitle: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, flex: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chipWithBreak: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  break: { width: 2, height: 24, borderRadius: 1 },
});
