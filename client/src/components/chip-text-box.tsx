// ─── chip-text-box.tsx ───
// The tag editor's text box on the web. A textarea can't style parts of its text, so
// the box is two layers: a styled copy of the text with its chips drawn, and over it
// the real textarea with its own text see-through, keeping only its caret and
// selection. chip-text-box.native.tsx is the phone version.
import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { usePalette } from '@/theme/palette';

import {
  CHIP_BOX_LINE_HEIGHT,
  CHIP_BOX_PADDING,
  ChipTextRuns,
  getChipBoxMinHeight,
  type ChipTextBoxProps,
} from './chip-text-runs';

// The prose with its chips. It grows to fit its text, as the root's editor does, so
// the textarea never scrolls away from the copy under it.
export function ChipTextBox({
  inputRef,
  label,
  placeholder,
  rows,
  text,
  runs,
  openIndex,
  selection,
  onChangeText,
  onSelectionChange,
  onKeyPress,
}: ChipTextBoxProps) {
  const palette = usePalette();
  const [copyHeight, setCopyHeight] = useState(0);

  // The textarea's text is see-through, so its caret takes the ink colour instead.
  useEffect(() => {
    const box = inputRef.current as unknown as HTMLTextAreaElement | null; // the DOM node, on the web
    if (box) box.style.caretColor = palette.text;
  }, [inputRef, palette.text]);

  return (
    <View style={[styles.frame, { backgroundColor: palette.field, borderColor: palette.border }]}>
      <Text
        aria-hidden
        selectable={false}
        style={[styles.text, styles.copy, { color: palette.text }]}
        onLayout={event => setCopyHeight(event.nativeEvent.layout.height)}>
        <ChipTextRuns runs={runs} openIndex={openIndex} palette={palette} />
        {/* Gives a trailing line break its line, as the textarea does. */}
        {'\u200b'}
      </Text>
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        accessibilityHint="Type / for a tag or @ for a link"
        multiline
        value={text}
        selection={selection}
        placeholder={placeholder}
        placeholderTextColor={palette.textDim}
        textAlignVertical="top"
        onChangeText={onChangeText}
        onSelectionChange={event => onSelectionChange(event.nativeEvent.selection)}
        onKeyPress={onKeyPress}
        style={[styles.text, styles.input, { height: Math.max(getChipBoxMinHeight(rows), copyHeight) }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { borderWidth: 1, borderRadius: 4 },
  // Both layers set their text alike, or the caret drifts from the glyphs it sits between.
  text: { padding: CHIP_BOX_PADDING, fontSize: 15, lineHeight: CHIP_BOX_LINE_HEIGHT },
  copy: { position: 'absolute', top: 0, left: 0, right: 0, pointerEvents: 'none' },
  input: { color: 'transparent', backgroundColor: 'transparent', overflow: 'hidden' },
});
