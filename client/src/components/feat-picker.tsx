// ─── feat-picker.tsx ───
// Choosing a feat: for a feature card that grants one (locked to its category
// when it names one), or added by hand, such as a background's Origin feat.
// Ported from the root feats.js picker.
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import {
  createFeatKey,
  getFeatPrerequisiteProblem,
  getHeldFeatIds,
  isAsiFeatureName,
  takeFeat,
} from '@/core/feature-choices.ts';
import { FEAT_CATEGORIES, getFeatCategoryLabel, type FeatDef, type GameData } from '@/core/game-data.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { applyChoiceEdit } from '@/state/character-edits';
import { usePalette } from '@/theme/palette';

import type { FeatPickerScope } from './feature-card';
import { MarkdownView } from './markdown-view';
import { CheckRow, ChoiceChip, ModalCard, SheetNote, SmallButton, TextBox } from './sheet-controls';

const ALL_CATEGORIES = 'all'; // the category filter value that shows every category

type FeatPickerProps = {
  scope: FeatPickerScope | null;
  character: CharacterMeta;
  data: GameData;
  lookUpRefName: RefNameLookup;
  onClose: () => void;
};

// The picker, open while `scope` is set.
export function FeatPicker({ scope, character, data, lookUpRefName, onClose }: FeatPickerProps) {
  const isLocked = !!scope?.category && !scope.isAnyCategory;
  const title = isLocked
    ? `Choose ${scope?.category === 'origin' ? 'an' : 'a'} ${getFeatCategoryLabel(scope?.category ?? '')} Feat`
    : 'Choose a Feat';
  return (
    <ModalCard
      isVisible={scope !== null}
      title={title}
      onClose={onClose}
      footer={<SmallButton label="Cancel" onPress={onClose} />}
    >
      {scope ? (
        <FeatPickerBody
          key={JSON.stringify(scope)}
          scope={scope}
          character={character}
          data={data}
          lookUpRefName={lookUpRefName}
          onClose={onClose}
        />
      ) : null}
    </ModalCard>
  );
}

function FeatPickerBody({
  scope,
  character,
  data,
  lookUpRefName,
  onClose,
}: FeatPickerProps & { scope: FeatPickerScope }) {
  const [category, setCategory] = useState(scope.category ?? ALL_CATEGORIES);
  const [query, setQuery] = useState('');
  const [isIgnoringPrereqs, setIgnoringPrereqs] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const categories =
    scope.category && !scope.isAnyCategory ? [scope.category] : [ALL_CATEGORIES, ...FEAT_CATEGORIES.map(c => c.id)];
  const entries = useMemo(() => {
    const held = getHeldFeatIds(character, data, scope.grantKey);
    const typed = query.trim().toLowerCase();
    return data.feats
      .filter(f => category === ALL_CATEGORIES || f.category === category)
      .filter(f => !(scope.isAsiExcluded && isAsiFeatureName(f.name)))
      .filter(f => !typed || f.name.toLowerCase().includes(typed))
      .map(feat => {
        let problem = '';
        if (!feat.isRepeatable && held.includes(feat.id)) problem = 'Already taken';
        else if (!isIgnoringPrereqs) problem = getFeatPrerequisiteProblem(feat, character, data);
        return { feat, problem };
      });
  }, [character, data, scope, category, query, isIgnoringPrereqs]);

  // As the grant of the card that opened the picker (replacing what it granted), or added by hand.
  const take = (featId: string) => {
    applyChoiceEdit(slot => takeFeat(slot, featId, scope.grantKey, createFeatKey()));
    onClose();
  };

  return (
    <>
      <SheetNote
        text={
          scope.grantKey
            ? 'Feats you don’t qualify for are greyed out.'
            : 'Add a feat from your background, or one your DM grants.'
        }
      />
      <TextBox label="Search" value={query} onChangeText={setQuery} placeholder="Feat name" autoCorrect={false} />
      <View style={styles.categories}>
        {categories.map(id => (
          <ChoiceChip
            key={id}
            label={id === ALL_CATEGORIES ? 'All' : getFeatCategoryLabel(id)}
            isSelected={id === category}
            onPress={() => setCategory(id)}
          />
        ))}
      </View>
      <CheckRow
        label="Ignore prerequisites"
        isChecked={isIgnoringPrereqs}
        onToggle={() => setIgnoringPrereqs(!isIgnoringPrereqs)}
      />
      {entries.length ? null : <SheetNote text="No feats match." />}
      {entries.map(({ feat, problem }) => (
        <FeatOption
          key={feat.id}
          feat={feat}
          problem={problem}
          isExpanded={expandedId === feat.id}
          lookUpRefName={lookUpRefName}
          onToggle={() => setExpandedId(expandedId === feat.id ? null : feat.id)}
          onTake={() => take(feat.id)}
        />
      ))}
    </>
  );
}

type FeatOptionProps = {
  feat: FeatDef;
  problem: string;
  isExpanded: boolean;
  lookUpRefName: RefNameLookup;
  onToggle: () => void;
  onTake: () => void;
};

function FeatOption({ feat, problem, isExpanded, lookUpRefName, onToggle, onTake }: FeatOptionProps) {
  const palette = usePalette();
  const meta = [
    getFeatCategoryLabel(feat.category),
    feat.prerequisite,
    feat.isRepeatable ? 'Repeatable' : '',
    feat.homebrew ? 'Homebrew' : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <View
      style={[
        styles.option,
        { borderColor: palette.border, backgroundColor: palette.surface, opacity: problem ? 0.65 : 1 },
      ]}
    >
      <View style={styles.optionHead}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          accessibilityHint={isExpanded ? 'Hides the description' : 'Shows the description'}
          onPress={onToggle}
          style={styles.optionName}
        >
          <Text style={[styles.name, { color: palette.text }]}>{feat.name}</Text>
          <Text style={[styles.meta, { color: palette.textDim }]}>{meta}</Text>
        </Pressable>
        <SmallButton label="Take" isPrimary isDisabled={!!problem} hint={problem || undefined} onPress={onTake} />
      </View>
      {problem ? <Text style={[styles.meta, { color: palette.danger }]}>{problem}</Text> : null}
      {isExpanded ? <MarkdownView source={feat.description} lookUpRefName={lookUpRefName} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 6 },
  optionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  optionName: { flex: 1, gap: 2 },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12 },
});
