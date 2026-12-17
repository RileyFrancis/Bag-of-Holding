// ─── feature-card.tsx ───
// One class feature, species trait or feat on the sheet: its level, name and
// description, folded shut with a tap on the name, and the pick it asks for.
// Ported from the root class-features.js, feature-choices.js and tag-choices.js.
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { ABILITIES, type AbilityId } from '@/core/constants.ts';
import { getEffectiveAbilityScore, getTagChoiceState, type TagChoiceState } from '@/core/effects.ts';
import {
  applyAbilityPicks,
  clearFeatureChoice,
  getAsiPickProblem,
  getAsiSummary,
  getFeatureChoice,
  writeFeatureChoice,
  type FeatureChoice,
} from '@/core/feature-choices.ts';
import { getFeatureCardKey, type CardScope, type FeatureRow } from '@/core/features.ts';
import { findFeatById, getFeatCategoryLabel, type GameData } from '@/core/game-data.ts';
import {
  applyTagChoicePick,
  canPickTagChoiceOption,
  getTagChip,
  getTagChoiceHeadText,
  type RefNameLookup,
} from '@/core/tag-chips.ts';
import { serializeTagNode, type TagNode, type TagValue } from '@/core/tags.ts';
import { asRecord } from '@/core/untyped.ts';
import { applyChoiceEdit } from '@/state/character-edits';
import { usePalette, type Palette } from '@/theme/palette';

import { ChipText, MarkdownView, type ChipBlockRenderer } from './markdown-view';
import { ChoiceChip, SmallButton } from './sheet-controls';

// What the feat picker may offer, from the card that opened it; null grantKey is a feat added by hand.
export type FeatPickerScope = {
  grantKey: string | null;
  category: string | null;
  isAnyCategory: boolean;
  isAsiExcluded: boolean;
};

// Cards folded shut this session, by card key.
const collapsedCardKeys = new Set<string>();

type FeatureCardProps = {
  row: FeatureRow;
  scope: CardScope;
  hasBadge: boolean;
  character: CharacterMeta;
  data: GameData;
  lookUpRefName: RefNameLookup;
  isReadOnly: boolean;
  pendingKeys: ReadonlySet<string>;
  onPickFeat: (scope: FeatPickerScope) => void;
  onRemove?: () => void;
  // The homebrew editor's preview: tag choices read and write this instead of the sheet,
  // and the picks a description asks for in prose are not offered.
  preview?: TagChoicePreview;
};

export type TagChoicePreview = {
  getChoice: (key: string) => TagChoiceState | null;
  onPick: (key: string, index: number) => void;
};

function getChoiceState({ preview, character, data }: FeatureCardProps, key: string): TagChoiceState | null {
  return preview ? preview.getChoice(key) : getTagChoiceState(character, data, key);
}

// One card; `scope` keys its fold state and its pick ('class', 'species', 'feat', 'grant', 'preview').
export function FeatureCard(props: FeatureCardProps) {
  const { row, scope, hasBadge, lookUpRefName, isReadOnly, pendingKeys, onRemove, preview } = props;
  const palette = usePalette();
  const key = getFeatureCardKey(row, scope);
  const [isExpanded, setExpanded] = useState(!collapsedCardKeys.has(key));
  const toggle = () => {
    if (isExpanded) collapsedCardKeys.add(key);
    else collapsedCardKeys.delete(key);
    setExpanded(!isExpanded);
  };

  // A row's own tag (a feat's category); otherwise the class when multiclassed,
  // and the subclass whenever a feature comes from one.
  const tagText =
    row.tag ??
    (row.subclassName
      ? row.showClass
        ? `${row.className} · ${row.subclassName}`
        : row.subclassName
      : row.showClass
        ? row.className
        : '');
  // A tag-granted feature's prose picks aren't tracked, so it offers none; its tag choices still work.
  const choice = row.owned && !row.isTagGranted && !preview ? getFeatureChoice(row) : null;
  const isPending = pendingKeys.has(key);
  const renderChipBlock: ChipBlockRenderer = chip => {
    if (!row.owned || chip.node.type !== 'tag' || chip.node.name !== 'choice') return null;
    const state = getChoiceState(props, `${key}:${chip.path}`);
    if (!state) return null;
    return <TagChoicePicker {...props} node={chip.node} choice={state} />;
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.surface,
          borderColor: isPending ? palette.pending : palette.border,
          opacity: row.owned ? 1 : 0.6,
        },
      ]}
    >
      <View style={styles.head}>
        {hasBadge ? (
          <Text
            style={[styles.badge, { color: palette.onAccent, backgroundColor: palette.accentSoft }]}
            accessibilityLabel={`Unlocked at level ${row.level}`}
          >
            {row.level}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          onPress={toggle}
          style={styles.nameButton}
        >
          <Text style={[styles.name, { color: palette.text }]}>{row.name}</Text>
          {tagText ? <Text style={[styles.tag, { color: palette.textDim }]}>{tagText}</Text> : null}
        </Pressable>
        {onRemove && !isReadOnly ? (
          <SmallButton
            label="Remove"
            hint="Removes this feat and takes back its ability score increase"
            onPress={onRemove}
          />
        ) : null}
      </View>
      {isExpanded ? (
        <MarkdownView source={row.description} lookUpRefName={lookUpRefName} renderChipBlock={renderChipBlock} />
      ) : null}
      {choice ? (
        <FeatureChoiceBlock {...props} choice={choice} cardKey={key} isPending={isPending} palette={palette} />
      ) : null}
    </View>
  );
}

// ─── THE PICK A FEATURE ASKS FOR ───

type ChoiceBlockProps = FeatureCardProps & {
  choice: FeatureChoice;
  cardKey: string;
  isPending: boolean;
  palette: Palette;
};

function FeatureChoiceBlock(props: ChoiceBlockProps) {
  const { choice, cardKey, character, data, isReadOnly, onPickFeat, palette } = props;
  const saved = (character.featureChoices ?? {})[cardKey];
  const pick = asRecord(saved);
  const knownFeat = typeof pick.feat === 'string' ? findFeatById(data, pick.feat) : null;
  const undo = () => applyChoiceEdit(slot => clearFeatureChoice(slot, cardKey));
  const featScope = (isAnyCategory: boolean, category: string | null, isAsiExcluded: boolean): FeatPickerScope => ({
    grantKey: cardKey,
    category,
    isAnyCategory,
    isAsiExcluded,
  });

  const chosen = (summary: string, extra?: ReactNode) => (
    <ChoiceFrame label="Chosen" palette={palette}>
      <Text style={[styles.summary, { color: palette.text }]}>{summary}</Text>
      {extra}
      <SmallButton label="Undo" isDisabled={isReadOnly} onPress={undo} />
    </ChoiceFrame>
  );

  if (choice.kind === 'options') {
    const isMade = typeof saved === 'string' && choice.options.includes(saved);
    return (
      <ChoiceFrame label={isMade ? 'Chosen' : 'Choose one'} palette={palette}>
        {choice.options.map(option => (
          <ChoiceChip
            key={option}
            label={option}
            isSelected={option === saved}
            isDisabled={isReadOnly}
            onPress={() => applyChoiceEdit(slot => writeFeatureChoice(slot, cardKey, saved === option ? null : option))}
          />
        ))}
      </ChoiceFrame>
    );
  }

  if (choice.kind === 'asi') {
    if (Array.isArray(pick.abilities)) return chosen(getAsiSummary(pick.abilities as string[]));
    if (knownFeat) return chosen(`Took ${knownFeat.name}`);
    if (pick.feat === true) {
      const name = (
        <SmallButton
          label="Choose which…"
          isDisabled={isReadOnly}
          onPress={() => onPickFeat(featScope(true, null, true))}
        />
      );
      return chosen('Took a feat instead', name);
    }
    return <AsiPicker {...props} onTakeFeat={() => onPickFeat(featScope(true, null, true))} />;
  }

  if (choice.kind === 'feat') {
    const scope = featScope(choice.isAnyCategory, choice.category, false);
    if (knownFeat) {
      return chosen(
        knownFeat.name,
        <SmallButton label="Change…" isDisabled={isReadOnly} onPress={() => onPickFeat(scope)} />,
      );
    }
    const category = choice.isAnyCategory ? '' : `${getFeatCategoryLabel(choice.category)} `;
    const article = /^[aeiou]/i.test(category || 'feat') ? 'an' : 'a';
    return (
      <ChoiceFrame label={`Choose ${article} ${category}feat`} palette={palette}>
        <SmallButton label="Choose feat…" isDisabled={isReadOnly} onPress={() => onPickFeat(scope)} />
      </ChoiceFrame>
    );
  }

  // An ability increase: +1 to one of the listed scores, up to the feat's cap.
  if (Array.isArray(pick.abilities) && pick.abilities.length) return chosen(getAsiSummary(pick.abilities as string[]));
  return (
    <ChoiceFrame
      label={choice.abilities.length > 1 ? 'Increase one score by 1' : 'Increase this score by 1'}
      palette={palette}
    >
      {choice.abilities.map(id => {
        const label = ABILITIES.find(a => a.id === id)?.label ?? id;
        const isAtMax = getEffectiveAbilityScore(character, data, id) >= choice.max;
        return (
          <SmallButton
            key={id}
            label={`+1 ${label}`}
            isDisabled={isReadOnly || isAtMax}
            hint={isAtMax ? `${label} is already ${choice.max}` : undefined}
            onPress={() => applyChoiceEdit(slot => applyAbilityPicks(slot, cardKey, [id]))}
          />
        );
      })}
    </ChoiceFrame>
  );
}

// Raise two scores by 1 or one by 2, or (where allowed) take a feat instead.
function AsiPicker(props: ChoiceBlockProps & { onTakeFeat: () => void }) {
  const { choice, cardKey, character, data, isReadOnly, palette, onTakeFeat } = props;
  const [picks, setPicks] = useState<(AbilityId | '')[]>(['', '']);
  const problem = getAsiPickProblem(character, data, picks);
  const setPick = (index: number, id: AbilityId) => setPicks(current => current.map((p, i) => (i === index ? id : p)));
  return (
    <ChoiceFrame label="Raise two scores by 1, or one score by 2" palette={palette}>
      {[0, 1].map(index => (
        <View key={index} style={styles.asiRow}>
          <Text style={[styles.asiLabel, { color: palette.textDim }]}>{index === 0 ? 'First +1' : 'Second +1'}</Text>
          {ABILITIES.map(a => (
            <ChoiceChip
              key={a.id}
              label={a.id.toUpperCase()}
              isSelected={picks[index] === a.id}
              isDisabled={isReadOnly}
              onPress={() => setPick(index, a.id)}
            />
          ))}
        </View>
      ))}
      <SmallButton
        label="Apply"
        isPrimary
        isDisabled={isReadOnly || !!problem}
        hint={problem || 'Adds these to your ability scores'}
        onPress={() => applyChoiceEdit(slot => applyAbilityPicks(slot, cardKey, picks as AbilityId[]))}
      />
      {problem && picks.every(Boolean) ? <Text style={{ color: palette.danger }}>{problem}</Text> : null}
      {choice.kind === 'asi' && choice.allowsFeat ? (
        <SmallButton label="Take a feat instead…" isDisabled={isReadOnly} onPress={onTakeFeat} />
      ) : null}
    </ChoiceFrame>
  );
}

function ChoiceFrame({ label, palette, children }: { label: string; palette: Palette; children: ReactNode }) {
  return (
    <View style={[styles.choice, { borderTopColor: palette.border }]}>
      <Text style={[styles.choiceLabel, { color: palette.accent }]}>{label}</Text>
      <View style={styles.choiceOptions}>{children}</View>
    </View>
  );
}

// ─── HOMEBREW TAG CHOICES ───

type TagChoicePickerProps = FeatureCardProps & { node: TagNode; choice: TagChoiceState };

// A homebrew `/choice` on an owned card: one button per option, and beneath a
// picked option that is itself a choice, its own picker.
function TagChoicePicker(props: TagChoicePickerProps) {
  const { node, choice, data, isReadOnly, lookUpRefName, preview } = props;
  const palette = usePalette();
  const optionsField = node.fields.options;
  const options = optionsField?.type === 'list' ? optionsField.items : [];
  const pick = (index: number) => {
    if (preview) preview.onPick(choice.key, index);
    else applyChoiceEdit(slot => applyTagChoicePick(slot, data, choice.key, index));
  };
  return (
    <View style={[styles.tagChoice, { borderColor: palette.border2 }]}>
      <Text style={[styles.choiceLabel, { color: palette.accent }]}>{getTagChoiceHeadText(choice)}</Text>
      {choice.status === 'stale' ? (
        <Text style={{ color: palette.danger }}>The options changed. Choose again.</Text>
      ) : null}
      <View style={styles.choiceOptions}>
        {options.map((option, index) => {
          const isPicked = choice.picks.includes(index);
          return (
            <Pressable
              key={index}
              accessibilityRole="button"
              accessibilityState={{
                selected: isPicked,
                disabled: isReadOnly || !canPickTagChoiceOption(choice, index),
              }}
              accessibilityHint={isPicked ? 'Undoes this pick' : undefined}
              disabled={isReadOnly || !canPickTagChoiceOption(choice, index)}
              onPress={() => pick(index)}
              style={({ pressed }) => [
                styles.tagOption,
                {
                  borderColor: isPicked ? palette.accent : palette.border2,
                  backgroundColor: isPicked ? palette.field : palette.panel,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text style={{ color: palette.text }}>{renderOptionText(option, lookUpRefName, palette)}</Text>
            </Pressable>
          );
        })}
      </View>
      {choice.picks.map(index => {
        const option = options[index];
        if (option?.type !== 'tag' || option.name !== 'choice') return null;
        const nested = getChoiceState(props, `${choice.key}.${index}`);
        if (!nested) return null;
        return <TagChoicePicker key={index} {...props} node={option} choice={nested} />;
      })}
    </View>
  );
}

function renderOptionText(option: TagValue, lookUpRefName: RefNameLookup, palette: Palette): ReactNode {
  if (option.type === 'tag' || option.type === 'ref') {
    return <ChipText chip={getTagChip(option, lookUpRefName)} palette={palette} />;
  }
  return serializeTagNode(option);
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  badge: {
    minWidth: 26,
    textAlign: 'center',
    borderRadius: 13,
    paddingHorizontal: 6,
    paddingVertical: 2,
    fontWeight: '700',
    overflow: 'hidden',
  },
  nameButton: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '700' },
  tag: { fontSize: 12 },
  choice: { borderTopWidth: 1, paddingTop: 8, gap: 6 },
  choiceLabel: { fontSize: 13, fontWeight: '700' },
  choiceOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  summary: { fontSize: 15, fontWeight: '600' },
  asiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center', width: '100%' },
  asiLabel: { fontSize: 12, width: 64 },
  tagChoice: { borderWidth: 1, borderRadius: 6, padding: 8, gap: 6 },
  tagOption: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 6 },
  pressed: { opacity: 0.7 },
});
