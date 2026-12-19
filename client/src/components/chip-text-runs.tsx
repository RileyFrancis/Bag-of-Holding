// ─── chip-text-runs.tsx ───
// What the tag editor's text box shares across platforms: its props, its sizes, and
// the prose with each tag or link drawn as a chip. chip-text-box.tsx (web) and
// chip-text-box.native.tsx put these runs in a box.
import type { RefObject } from 'react';
import {
  StyleSheet,
  Text,
  type TextInputInstance,
  type TextInputKeyPressEvent,
  type TextStyle,
} from 'react-native';

import type { ChipLook, EditorRun, EditorSelection } from '@/core/tag-editor.ts';
import { withAlpha, type Palette } from '@/theme/palette';

export const CHIP_BOX_LINE_HEIGHT = 22; // px
export const CHIP_BOX_PADDING = 10; // px, each side
export const CHIP_BOX_MAX_LINES = 14; // on a phone; then the box scrolls

// The text box's props: the box shows `text`, drawn as `runs`, and reports edits back.
export type ChipTextBoxProps = {
  inputRef: RefObject<TextInputInstance | null>;
  label: string;
  placeholder?: string;
  rows: number;
  text: string;
  runs: EditorRun[];
  // The chip whose fields are open, as its place in the document.
  openIndex: number | null;
  // A caret the box must take up, or undefined to leave it where the user put it.
  selection: EditorSelection | undefined;
  onChangeText: (text: string) => void;
  onSelectionChange: (selection: EditorSelection) => void;
  onKeyPress: (event: TextInputKeyPressEvent) => void;
};

// The height of an empty box `rows` lines tall.
export function getChipBoxMinHeight(rows: number): number {
  return rows * CHIP_BOX_LINE_HEIGHT + 2 * CHIP_BOX_PADDING;
}

function getChipLookStyle(look: ChipLook, palette: Palette): TextStyle {
  switch (look) {
    case 'ref':
      return { color: palette.accent, backgroundColor: withAlpha(palette.accent, 0.12) };
    case 'missing-ref':
      return { color: palette.textDim, backgroundColor: withAlpha(palette.textDim, 0.14) };
    case 'effect':
      return { color: palette.text, backgroundColor: withAlpha(palette.accentSoft, 0.3) };
    case 'problem':
    case 'invalid':
      return { color: palette.danger, backgroundColor: withAlpha(palette.danger, 0.12) };
  }
}

type ChipTextRunsProps = { runs: EditorRun[]; openIndex: number | null; palette: Palette };

// The box's text as Text runs: prose as it is, each chip on a tint, its brackets
// hidden so they read as padding. On the web these runs sit under a see-through
// textarea, so a style here may change colours and decoration only, never anything
// that moves a glyph (font, weight, size, spacing, padding) or the caret drifts.
export function ChipTextRuns({ runs, openIndex, palette }: ChipTextRunsProps) {
  return runs.map((run, i) => {
    if (run.type === 'text') return run.text;
    const isOpen = run.index === openIndex;
    const decoration = run.look === 'ref' ? 'underline' : run.look === 'missing-ref' ? 'line-through' : 'none';
    return (
      <Text
        key={i}
        style={[
          styles.chip,
          getChipLookStyle(run.look, palette),
          isOpen && { backgroundColor: withAlpha(palette.accent, 0.32) },
        ]}>
        <Text style={styles.bracket}>{run.open}</Text>
        <Text style={{ textDecorationLine: decoration }}>{run.name}</Text>
        <Text style={styles.bracket}>{run.close}</Text>
      </Text>
    );
  });
}

const styles = StyleSheet.create({
  // Rounds the tint on the web; a phone's box ignores it.
  chip: { borderRadius: 3 },
  bracket: { color: 'transparent' },
});
