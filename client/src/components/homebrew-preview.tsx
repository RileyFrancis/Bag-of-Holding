// ─── homebrew-preview.tsx ───
// The homebrew editor's preview: the entry drawn as the app will show it, what its
// tags do to a sample character, and the problems in its tags, each leading back to
// its chip. Ported from the root homebrew-preview.js; the working out is
// core/homebrew-preview.ts.
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { createBlankCharacterMeta } from '@/core/character.ts';
import type { HomebrewKind } from '@/core/constants.ts';
import { RARITY_LABELS } from '@/core/constants.ts';
import { formatCost, hasCost } from '@/core/cost.ts';
import { collectTagEffects, type EffectsReport } from '@/core/effects.ts';
import type { SpellDef } from '@/core/game-data.ts';
import type { HomebrewValues } from '@/core/homebrew-forms.ts';
import {
  applyPreviewPick,
  canTryHomebrew,
  getHomebrewPreview,
  getHomebrewTagProblems,
  getTryItLines,
  PREVIEW_SAMPLE_SCORE,
  type HomebrewPreview,
  type TagFieldProblem,
} from '@/core/homebrew-preview.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import type { RefIndex } from '@/core/refs.ts';
import { getShapeWeight } from '@/core/shapes.ts';
import { formatWeight, getItemUnitWeight, isStackable } from '@/core/stacking.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import type { UnknownRecord } from '@/core/untyped.ts';
import { getGameData } from '@/state/game-data';
import { usePalette } from '@/theme/palette';

import { FeatureCard } from './feature-card';
import { ShapePreview } from './item-visuals';
import { MarkdownView } from './markdown-view';
import { ChoiceChip, SmallButton, Stepper } from './sheet-controls';
import { SpellCard } from './spell-card';

const MAX_LEVEL = 20;
const LEVEL_STOPS = [1, 5, 10, 15, 20];
// The cards only need someone to belong to: their picks go through the preview.
const SAMPLE_CHARACTER = createBlankCharacterMeta();
const NO_PENDING_KEYS: ReadonlySet<string> = new Set();

type HomebrewPreviewPaneProps = {
  kind: HomebrewKind;
  values: HomebrewValues;
  refs: RefIndex;
  // The sample character's level and tag picks, kept by the screen.
  level: number;
  picks: UnknownRecord;
  onLevel: (level: number) => void;
  onPicks: (picks: UnknownRecord) => void;
  onProblem: (problem: TagFieldProblem) => void;
};

// The whole preview for a form as it stands.
export function HomebrewPreviewPane(props: HomebrewPreviewPaneProps) {
  const { kind, values, refs, level, picks, onLevel, onPicks, onProblem } = props;
  const preview = getHomebrewPreview(kind, values, level);
  const report = collectTagEffects(preview.sources, picks);
  const lookUpRefName: RefNameLookup = (refKind, id) => refs.resolveRef(refKind, id)?.name ?? null;
  return (
    <View style={styles.pane}>
      {preview.hasLevels ? <LevelPicker level={level} onLevel={onLevel} /> : null}
      {kind === 'spell' ? <SpellPreview preview={preview} lookUpRefName={lookUpRefName} /> : null}
      {kind === 'item' ? <ItemPreview preview={preview} lookUpRefName={lookUpRefName} /> : null}
      {kind !== 'spell' && kind !== 'item' ? (
        <CardsPreview
          preview={preview}
          report={report}
          lookUpRefName={lookUpRefName}
          onPick={(key, index) => {
            const next = applyPreviewPick(picks, report, key, index);
            if (next) onPicks(next);
          }}
        />
      ) : null}
      {canTryHomebrew(kind) ? (
        <TryIt
          who={`${preview.hasLevels ? `Level ${level}, every` : 'Every'} score ${PREVIEW_SAMPLE_SCORE}`}
          lines={getTryItLines(preview, report, refs)}
          onClear={Object.keys(picks).length ? () => onPicks({}) : null}
        />
      ) : null}
      <Problems problems={getHomebrewTagProblems(kind, values, refs)} onProblem={onProblem} />
    </View>
  );
}

// ─── THE ENTRY ───

// Which level of the class the sample character has reached.
function LevelPicker({ level, onLevel }: { level: number; onLevel: (level: number) => void }) {
  return (
    <View style={styles.row}>
      <Stepper
        label="Level"
        value={level}
        canDown={level > 1}
        canUp={level < MAX_LEVEL}
        onStep={delta => onLevel(level + delta)}
      />
      {LEVEL_STOPS.map(stop => (
        <ChoiceChip key={stop} label={`Level ${stop}`} isSelected={stop === level} onPress={() => onLevel(stop)} />
      ))}
    </View>
  );
}

function PreviewHeading({ name, facts, color }: { name: string; facts: string[]; color?: string }) {
  const palette = usePalette();
  return (
    <View>
      <Text style={[styles.name, { color: color ?? palette.text }]} accessibilityRole="header">
        {name}
      </Text>
      {facts.length ? <Text style={{ color: palette.textDim }}>{facts.join(' · ')}</Text> : null}
    </View>
  );
}

type PreviewPartProps = { preview: HomebrewPreview; lookUpRefName: RefNameLookup };

type CardsPreviewProps = PreviewPartProps & {
  report: EffectsReport;
  onPick: (key: string, index: number) => void;
};

// A card per feature or trait, those above the sample level dimmed.
function CardsPreview({ preview, report, lookUpRefName, onPick }: CardsPreviewProps) {
  const data = getGameData();
  return (
    <View style={styles.block}>
      <PreviewHeading name={preview.name} facts={preview.facts} />
      {preview.description.trim() ? <MarkdownView source={preview.description} lookUpRefName={lookUpRefName} /> : null}
      {preview.rows.map((row, index) => (
        <FeatureCard
          key={row.id || index}
          row={row}
          scope="preview"
          hasBadge={preview.hasLevels}
          character={SAMPLE_CHARACTER}
          data={data}
          lookUpRefName={lookUpRefName}
          isReadOnly={false}
          pendingKeys={NO_PENDING_KEYS}
          onPickFeat={() => {}}
          preview={{ getChoice: key => report.choices[key] ?? null, onPick }}
        />
      ))}
    </View>
  );
}

function SpellPreview({ preview, lookUpRefName }: PreviewPartProps) {
  const palette = usePalette();
  const classes = Array.isArray(preview.entry.classes) ? (preview.entry.classes as string[]) : [];
  const spell = { ...preview.entry, id: 'preview', name: preview.name, classes } as unknown as SpellDef;
  return (
    <View style={styles.block}>
      <SpellCard spell={spell} lookUpRefName={lookUpRefName} />
      {classes.length ? (
        <Text style={{ color: palette.textDim }}>
          {`On the ${classes.join(', ')} spell list${classes.length > 1 ? 's' : ''}`}
        </Text>
      ) : null}
    </View>
  );
}

// What the item weighs and costs, its shape, and its text.
function ItemPreview({ preview, lookUpRefName }: PreviewPartProps) {
  const palette = usePalette();
  const item = preview.entry as unknown as ItemTemplate;
  const color = palette.rarity[item.rarity] ?? palette.rarity.common;
  const facts = [
    RARITY_LABELS[item.rarity],
    isStackable(item) ? `${formatWeight(getItemUnitWeight(item))} lb each` : `${getShapeWeight(item.shape)} lb`,
    hasCost(item.cost) ? formatCost(item.cost) : '',
    [item.damage, item.damage && item.damageType].filter(Boolean).join(' '),
    item.mastery ? `Mastery: ${item.mastery}` : '',
    item.attunement ? 'Requires attunement' : '',
    item.container ? `Holds ${item.containerCols}×${item.containerRows}` : '',
  ].filter(Boolean);
  return (
    <View style={[styles.item, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <PreviewHeading name={preview.name} facts={facts} color={color} />
      {isStackable(item) ? null : <ShapePreview shape={item.shape} color={color} cellSize={12} />}
      {item.description?.trim() ? <MarkdownView source={item.description} lookUpRefName={lookUpRefName} /> : null}
      {item.tags.length ? <Text style={{ color: palette.textDim }}>{item.tags.join(', ')}</Text> : null}
    </View>
  );
}

// ─── TRY IT AND PROBLEMS ───

type TryItProps = {
  who: string;
  lines: { text: string; isQuiet: boolean }[];
  // Null when no pick has been made.
  onClear: (() => void) | null;
};

function TryIt({ who, lines, onClear }: TryItProps) {
  const palette = usePalette();
  const shown = lines.length ? lines : [{ text: 'Nothing yet. Tags you add show what they do here.', isQuiet: true }];
  return (
    <View style={[styles.section, { borderTopColor: palette.border }]}>
      <View style={styles.row}>
        <Text style={[styles.sectionTitle, { color: palette.accent }]}>Try it</Text>
        <Text style={[styles.sectionNote, { color: palette.textDim }]}>{who}</Text>
        {onClear ? <SmallButton label="Clear picks" onPress={onClear} /> : null}
      </View>
      {shown.map((line, index) => (
        <Text key={index} style={{ color: line.isQuiet ? palette.textDim : palette.text }}>
          {line.text}
        </Text>
      ))}
    </View>
  );
}

type ProblemsProps = { problems: TagFieldProblem[]; onProblem: (problem: TagFieldProblem) => void };

// Each problem, leading to its chip in the form.
function Problems({ problems, onProblem }: ProblemsProps) {
  const palette = usePalette();
  if (!problems.length) return null;
  return (
    <View style={[styles.section, { borderTopColor: palette.border }]}>
      <Text style={[styles.sectionTitle, { color: palette.danger }]}>{`Problems (${problems.length})`}</Text>
      {problems.map((problem, index) => (
        <Pressable
          key={index}
          accessibilityRole="button"
          accessibilityHint="Shows it in the form"
          onPress={() => onProblem(problem)}
          style={({ pressed }) => [styles.problem, { borderColor: palette.danger }, pressed && styles.pressed]}
        >
          <Text style={[styles.sectionNote, { color: palette.textDim }]}>{problem.where}</Text>
          <Text style={{ color: palette.text }}>{problem.message}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pane: { gap: 14 },
  block: { gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  name: { fontSize: 20, fontWeight: '700' },
  item: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8 },
  section: { borderTopWidth: 1, paddingTop: 10, gap: 6 },
  sectionTitle: { fontSize: 16, fontWeight: '700' },
  sectionNote: { fontSize: 12 },
  problem: { borderLeftWidth: 3, paddingLeft: 8, paddingVertical: 4 },
  pressed: { opacity: 0.7 },
});
