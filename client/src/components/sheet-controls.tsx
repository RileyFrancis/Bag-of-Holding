// ─── sheet-controls.tsx ───
// The pieces the character sheet and its dialogs are built from: titled sections,
// tile grids, boxes for numbers and text, option rows, check rows, steppers, small
// buttons and a modal card. Coloured from the palette; sized for a thumb.
import { Children, useState, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { usePalette } from '@/theme/palette';

const TILE_GAP = 8; // px between the tiles of a TileGrid

// Sections folded shut this session, by collapse key.
const collapsedSectionKeys = new Set<string>();

// ─── LAYOUT ───

type SheetSectionProps = {
  title: string;
  action?: ReactNode;
  isPending?: boolean;
  // Given, a tap on the title folds the section; the key remembers it for the session.
  collapseKey?: string;
  children: ReactNode;
};

// A titled block of the sheet; `action` sits at the right of the title.
export function SheetSection({ title, action, isPending = false, collapseKey, children }: SheetSectionProps) {
  const palette = usePalette();
  const [isCollapsed, setCollapsed] = useState(!!collapseKey && collapsedSectionKeys.has(collapseKey));
  const toggle = () => {
    if (!collapseKey) return;
    if (isCollapsed) collapsedSectionKeys.delete(collapseKey);
    else collapsedSectionKeys.add(collapseKey);
    setCollapsed(!isCollapsed);
  };
  const heading = (
    <Text style={[styles.sectionTitle, { color: palette.accent }]} accessibilityRole="header" numberOfLines={1}>
      {title}
    </Text>
  );
  return (
    <View
      style={[
        styles.section,
        { backgroundColor: palette.panel, borderColor: isPending ? palette.pending : palette.border },
      ]}
    >
      <View style={[styles.sectionHead, !isCollapsed && [styles.openHead, { borderBottomColor: palette.border }]]}>
        {collapseKey ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: !isCollapsed }}
            accessibilityHint={isCollapsed ? `Shows ${title}` : `Folds ${title} away`}
            hitSlop={6}
            onPress={toggle}
            style={({ pressed }) => [styles.sectionToggle, pressed && styles.dimmed]}
          >
            <Text style={[styles.chevron, { color: palette.textDim }]}>{isCollapsed ? '▸' : '▾'}</Text>
            {heading}
          </Pressable>
        ) : (
          heading
        )}
        {isCollapsed ? null : action}
      </View>
      {isCollapsed ? null : children}
    </View>
  );
}

type TileGridProps = {
  // The column counts to choose from, widest first; the first whose tiles fit is used.
  columnChoices: readonly number[];
  minTileWidth: number;
  children: ReactNode;
};

// Tiles in equal columns sized from the grid's own width, so six abilities sit
// 6, 3 or 2 across and never 5 + 1. Each row's tiles share the tallest's height.
export function TileGrid({ columnChoices, minTileWidth, children }: TileGridProps) {
  const [width, setWidth] = useState(0);
  const fits = (n: number) => n * minTileWidth + (n - 1) * TILE_GAP <= width;
  const columns = columnChoices.find(fits) ?? columnChoices[columnChoices.length - 1];
  const tileWidth = width ? (width - (columns - 1) * TILE_GAP) / columns : undefined;
  return (
    <View style={styles.tileGrid} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={tileWidth ? { width: tileWidth } : styles.unmeasuredTile}>
          {child}
        </View>
      ))}
    </View>
  );
}

// A quiet line of explanation inside a section.
export function SheetNote({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.note, { color: palette.textDim }]}>{text}</Text>;
}

type StatTileProps = { label: string; value: string; detail?: string; style?: StyleProp<ViewStyle> };

// A label over a value, for the derived numbers the rules work out.
export function StatTile({ label, value, detail, style }: StatTileProps) {
  const palette = usePalette();
  return (
    <View
      style={[styles.tile, { backgroundColor: palette.surface, borderColor: palette.border }, style]}
      accessible
      accessibilityLabel={`${label} ${value}`}
    >
      <Text style={[styles.tileLabel, { color: palette.textDim }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.tileValue, { color: palette.text }]}>{value}</Text>
      {detail ? <Text style={[styles.tileDetail, { color: palette.accent }]}>{detail}</Text> : null}
    </View>
  );
}

// ─── INPUTS ───

type NumberInputProps = {
  label: string;
  value: number;
  onChangeValue: (text: string) => void;
  isDisabled?: boolean;
  style?: StyleProp<TextStyle>;
};

// A bare number field. What is typed stays on screen until the field loses focus,
// so clearing it to type a new number doesn't snap it to 0 mid-edit.
export function NumberInput({ label, value, onChangeValue, isDisabled = false, style }: NumberInputProps) {
  const palette = usePalette();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextInput
      accessibilityLabel={label}
      editable={!isDisabled}
      keyboardType="numbers-and-punctuation"
      inputMode="numeric"
      selectTextOnFocus
      value={draft ?? String(value)}
      onFocus={() => setDraft(String(value))}
      onBlur={() => setDraft(null)}
      onChangeText={text => {
        setDraft(text);
        onChangeValue(text);
      }}
      style={[styles.numberInput, { color: palette.text, backgroundColor: palette.field }, style]}
    />
  );
}

type NumberBoxProps = {
  label: string;
  value: number;
  onChangeValue: (text: string) => void;
  isDisabled?: boolean;
  detail?: string;
  style?: StyleProp<ViewStyle>;
};

// A labelled number box: a tile around a NumberInput.
export function NumberBox({ label, value, onChangeValue, isDisabled = false, detail, style }: NumberBoxProps) {
  const palette = usePalette();
  return (
    <View style={[styles.tile, { backgroundColor: palette.surface, borderColor: palette.border }, style]}>
      <Text style={[styles.tileLabel, { color: palette.textDim }]} numberOfLines={1}>
        {label}
      </Text>
      <NumberInput label={label} value={value} isDisabled={isDisabled} onChangeValue={onChangeValue} />
      {detail ? <Text style={[styles.tileDetail, { color: palette.accent }]}>{detail}</Text> : null}
    </View>
  );
}

type SelectTileProps<T extends string> = {
  label: string;
  options: readonly T[];
  value: T;
  onSelect: (value: T) => void;
  isDisabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

// A tile showing one choice of a short fixed list; tapping it opens the list.
// Takes a tile's room where an OptionRow would take a row of chips.
export function SelectTile<T extends string>({
  label,
  options,
  value,
  onSelect,
  isDisabled = false,
  style,
}: SelectTileProps<T>) {
  const palette = usePalette();
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value}`}
        accessibilityHint={isDisabled ? undefined : `Changes ${label}`}
        accessibilityState={{ disabled: isDisabled }}
        disabled={isDisabled}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [
          styles.tile,
          { backgroundColor: palette.surface, borderColor: palette.border },
          style,
          pressed && styles.dimmed,
        ]}
      >
        <Text style={[styles.tileLabel, { color: palette.textDim }]} numberOfLines={1}>
          {label}
        </Text>
        <View style={[styles.selectValue, { backgroundColor: palette.field }]}>
          <Text style={[styles.selectText, { color: palette.text }]} numberOfLines={1}>
            {value}
          </Text>
          {isDisabled ? null : <Text style={[styles.selectCaret, { color: palette.textDim }]}>▾</Text>}
        </View>
      </Pressable>
      <ModalCard
        isVisible={isOpen}
        title={label}
        onClose={() => setOpen(false)}
        footer={<SmallButton label="Done" isPrimary onPress={() => setOpen(false)} />}
      >
        <OptionRow
          options={options}
          value={value}
          onSelect={option => {
            onSelect(option);
            setOpen(false);
          }}
        />
      </ModalCard>
    </>
  );
}

type TextBoxProps = TextInputProps & { label: string; isDisabled?: boolean; note?: string };

// A labelled text box; multiline for the proficiency lists and the written sections.
export function TextBox({ label, isDisabled = false, note, style, multiline, ...inputProps }: TextBoxProps) {
  const palette = usePalette();
  return (
    <View style={styles.textBox}>
      <Text style={[styles.tileLabel, { color: palette.textDim }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        editable={!isDisabled}
        multiline={multiline}
        placeholderTextColor={palette.textDim}
        textAlignVertical={multiline ? 'top' : 'center'}
        style={[
          styles.textInput,
          multiline && styles.multiline,
          { color: palette.text, backgroundColor: palette.field, borderColor: palette.border },
          style,
        ]}
        {...inputProps}
      />
      {note ? <Text style={[styles.note, { color: palette.accent }]}>{note}</Text> : null}
    </View>
  );
}

type OptionRowProps<T extends string> = {
  label?: string;
  options: readonly T[];
  value: T;
  onSelect: (value: T) => void;
  isDisabled?: boolean;
};

// A row of mutually exclusive options, for the short fixed lists (size, hit die).
export function OptionRow<T extends string>({
  label,
  options,
  value,
  onSelect,
  isDisabled = false,
}: OptionRowProps<T>) {
  const palette = usePalette();
  return (
    <View style={styles.optionBlock}>
      {label ? <Text style={[styles.tileLabel, { color: palette.textDim }]}>{label}</Text> : null}
      <View style={styles.wrapRow} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(option => (
          <ChoiceChip
            key={option}
            label={option}
            isSelected={option === value}
            isDisabled={isDisabled}
            onPress={() => onSelect(option)}
          />
        ))}
      </View>
    </View>
  );
}

type ChoiceChipProps = {
  label: string;
  isSelected: boolean;
  onPress: () => void;
  isDisabled?: boolean;
  hint?: string;
  // Drawn before the label, such as a school's glyph.
  icon?: ReactNode;
};

// A pressable chip that shows whether it is the one chosen.
export function ChoiceChip({ label, isSelected, onPress, isDisabled = false, hint, icon }: ChoiceChipProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected, disabled: isDisabled }}
      accessibilityHint={hint}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: isSelected ? palette.accent : palette.surface,
          borderColor: isSelected ? palette.accent : palette.border2,
        },
        (pressed || isDisabled) && styles.dimmed,
      ]}
    >
      {icon}
      <Text style={[styles.chipText, { color: isSelected ? palette.onAccent : palette.text }]}>{label}</Text>
    </Pressable>
  );
}

type CheckRowProps = { label: string; isChecked: boolean; onToggle: () => void; isDisabled?: boolean; hint?: string };

// A checkbox with its label; `hint` says why a locked one is locked.
export function CheckRow({ label, isChecked, onToggle, isDisabled = false, hint }: CheckRowProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: isChecked, disabled: isDisabled }}
      accessibilityHint={hint || undefined}
      disabled={isDisabled}
      onPress={onToggle}
      style={({ pressed }) => [styles.checkRow, pressed && styles.dimmed]}
    >
      <View
        style={[
          styles.checkBox,
          { borderColor: palette.border2, backgroundColor: isChecked ? palette.accent : palette.field },
        ]}
      >
        {isChecked ? <Text style={[styles.checkMark, { color: palette.onAccent }]}>✓</Text> : null}
      </View>
      <Text style={[styles.checkLabel, { color: isDisabled && !isChecked ? palette.textDim : palette.text }]}>
        {label}
      </Text>
      {hint ? <Text style={[styles.checkHint, { color: palette.textDim }]}>{hint}</Text> : null}
    </Pressable>
  );
}

type SmallButtonProps = {
  label: string;
  onPress: () => void;
  isDisabled?: boolean;
  isPrimary?: boolean;
  hint?: string;
  accessibilityLabel?: string;
};

// A compact button for actions inside a section.
export function SmallButton({
  label,
  onPress,
  isDisabled = false,
  isPrimary = false,
  hint,
  accessibilityLabel,
}: SmallButtonProps) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={hint}
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.smallButton,
        {
          backgroundColor: isPrimary ? palette.accent : palette.surface,
          borderColor: isPrimary ? palette.accent : palette.border2,
        },
        (pressed || isDisabled) && styles.dimmed,
      ]}
    >
      <Text style={[styles.smallButtonText, { color: isPrimary ? palette.onAccent : palette.text }]}>{label}</Text>
    </Pressable>
  );
}

type StepperProps = { label: string; value: number; canDown: boolean; canUp: boolean; onStep: (delta: number) => void };

// − value + for a small count.
export function Stepper({ label, value, canDown, canUp, onStep }: StepperProps) {
  const palette = usePalette();
  return (
    <View style={styles.stepper} accessibilityLabel={label}>
      <SmallButton label="−" accessibilityLabel={`Fewer: ${label}`} isDisabled={!canDown} onPress={() => onStep(-1)} />
      <Text style={[styles.stepperValue, { color: palette.text }]}>{value}</Text>
      <SmallButton label="+" accessibilityLabel={`More: ${label}`} isDisabled={!canUp} onPress={() => onStep(1)} />
    </View>
  );
}

// ─── DIALOGS ───

type ModalCardProps = {
  isVisible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
};

// A dialog over the screen. Android's back button and a tap on the veil close it.
export function ModalCard({ isVisible, title, onClose, children, footer }: ModalCardProps) {
  const palette = usePalette();
  return (
    <Modal visible={isVisible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }]}
          accessibilityLabel="Close"
          onPress={onClose}
        />
        <View style={[styles.modalBox, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.modalTitle, { color: palette.accent }]} accessibilityRole="header">
            {title}
          </Text>
          <ScrollView contentContainerStyle={styles.modalBody} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {footer ? <View style={styles.modalFooter}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  section: { borderWidth: 1, borderRadius: 8, padding: 10, gap: 8 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 28,
  },
  openHead: { borderBottomWidth: 1, paddingBottom: 6 },
  sectionToggle: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  chevron: { fontSize: 13, width: 12 },
  sectionTitle: { fontSize: 14, fontWeight: '800', flexShrink: 1, textTransform: 'uppercase', letterSpacing: 1.2 },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP },
  unmeasuredTile: { flexGrow: 1, flexBasis: '30%' },
  note: { fontSize: 13, lineHeight: 18 },
  tile: { borderWidth: 1, borderRadius: 6, padding: 8, alignItems: 'center', gap: 2, minWidth: 92, flexGrow: 1 },
  tileLabel: { fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 },
  tileValue: { fontSize: 20, fontWeight: '700' },
  selectValue: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    alignSelf: 'stretch',
    borderRadius: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  selectText: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  selectCaret: { fontSize: 12 },
  tileDetail: { fontSize: 12, fontWeight: '600' },
  numberInput: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    minWidth: 64,
    borderRadius: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  textBox: { gap: 4 },
  textInput: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  multiline: { minHeight: 72 },
  optionBlock: { gap: 4 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chipText: { fontSize: 14, fontWeight: '600' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  checkBox: { width: 22, height: 22, borderWidth: 1, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  checkMark: { fontSize: 14, fontWeight: '700' },
  checkLabel: { fontSize: 15 },
  checkHint: { fontSize: 12, flexShrink: 1 },
  smallButton: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 10, paddingVertical: 6, alignItems: 'center' },
  smallButtonText: { fontSize: 14, fontWeight: '600' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepperValue: { fontSize: 18, fontWeight: '700', minWidth: 28, textAlign: 'center' },
  dimmed: { opacity: 0.55 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  modalBox: { width: '100%', maxWidth: 520, maxHeight: '90%', padding: 18, borderWidth: 1, borderRadius: 6, gap: 10 },
  modalTitle: { fontSize: 20, fontWeight: '700' },
  modalBody: { gap: 10, paddingBottom: 4 },
  modalFooter: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 },
});
