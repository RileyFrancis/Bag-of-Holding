// ─── chip-text-box.native.tsx ───
// The tag editor's text box on a phone: the box draws its text as styled runs
// itself, so each chip is tinted where it sits in the prose. chip-text-box.tsx is
// the web version.
import { StyleSheet, TextInput } from 'react-native';

import { usePalette } from '@/theme/palette';

import {
  CHIP_BOX_LINE_HEIGHT,
  CHIP_BOX_MAX_LINES,
  CHIP_BOX_PADDING,
  ChipTextRuns,
  getChipBoxMinHeight,
  type ChipTextBoxProps,
} from './chip-text-runs';

// The prose with its chips, growing with the text up to a cap and then scrolling.
export function ChipTextBox({
  inputRef,
  label,
  placeholder,
  rows,
  runs,
  openIndex,
  selection,
  onChangeText,
  onSelectionChange,
  onKeyPress,
}: ChipTextBoxProps) {
  const palette = usePalette();
  // The runs are the box's text, given as children; a box can't take `value` as well.
  return (
    <TextInput
      ref={inputRef}
      accessibilityLabel={label}
      accessibilityHint="Type / for a tag or @ for a link"
      multiline
      selection={selection}
      placeholder={placeholder}
      placeholderTextColor={palette.textDim}
      textAlignVertical="top"
      onChangeText={onChangeText}
      onSelectionChange={event => onSelectionChange(event.nativeEvent.selection)}
      onKeyPress={onKeyPress}
      style={[
        styles.box,
        { minHeight: getChipBoxMinHeight(rows), maxHeight: getChipBoxMinHeight(CHIP_BOX_MAX_LINES) },
        { color: palette.text, backgroundColor: palette.field, borderColor: palette.border },
      ]}>
      <ChipTextRuns runs={runs} openIndex={openIndex} palette={palette} />
    </TextInput>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderRadius: 4,
    padding: CHIP_BOX_PADDING,
    fontSize: 15,
    lineHeight: CHIP_BOX_LINE_HEIGHT,
  },
});
