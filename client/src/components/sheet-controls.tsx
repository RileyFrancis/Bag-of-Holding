// ─── sheet-controls.tsx ───
// The pieces the character sheet and its dialogs are built from: titled sections,
// boxes for numbers and text, option rows, check rows, steppers, small buttons and
// a modal card. Coloured from the palette; sized for a thumb.
import { useState, type ReactNode } from 'react';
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
  type ViewStyle,
} from 'react-native';

import { usePalette } from '@/theme/palette';

// ─── LAYOUT ───

type SheetSectionProps = { title: string; action?: ReactNode; isPending?: boolean; children: ReactNode };

// A titled block of the sheet; `action` sits at the right of the title.
export function SheetSection({ title, action, isPending = false, children }: SheetSectionProps) {
  const palette = usePalette();
  return (
    <View
      style={[
        styles.section,
        { backgroundColor: palette.panel, borderColor: isPending ? palette.pending : palette.border },
      ]}
    >
      <View style={[styles.sectionHead, { borderBottomColor: palette.border }]}>
        <Text style={[styles.sectionTitle, { color: palette.accent }]} accessibilityRole="header">
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  );
}

// A quiet line of explanation inside a section.
export function SheetNote({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.note, { color: palette.textDim }]}>{text}</Text>;
}

// A label over a value, for the derived numbers the rules work out.
export function StatTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  const palette = usePalette();
  return (
    <View
      style={[styles.tile, { backgroundColor: palette.surface, borderColor: palette.border }]}
      accessible
      accessibilityLabel={`${label} ${value}`}
    >
      <Text style={[styles.tileLabel, { color: palette.textDim }]}>{label}</Text>
      <Text style={[styles.tileValue, { color: palette.text }]}>{value}</Text>
      {detail ? <Text style={[styles.tileDetail, { color: palette.accent }]}>{detail}</Text> : null}
    </View>
  );
}

// ─── INPUTS ───

type NumberBoxProps = {
  label: string;
  value: number;
  onChangeValue: (text: string) => void;
  isDisabled?: boolean;
  detail?: string;
  style?: StyleProp<ViewStyle>;
};

// A labelled number box. What is typed stays on screen until the box loses focus,
// so clearing it to type a new number doesn't snap it to 0 mid-edit.
export function NumberBox({ label, value, onChangeValue, isDisabled = false, detail, style }: NumberBoxProps) {
  const palette = usePalette();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <View style={[styles.tile, { backgroundColor: palette.surface, borderColor: palette.border }, style]}>
      <Text style={[styles.tileLabel, { color: palette.textDim }]}>{label}</Text>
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
        style={[styles.numberInput, { color: palette.text, backgroundColor: palette.field }]}
      />
      {detail ? <Text style={[styles.tileDetail, { color: palette.accent }]}>{detail}</Text> : null}
    </View>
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
  section: { borderWidth: 1, borderRadius: 6, padding: 12, gap: 10 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderBottomWidth: 1,
    paddingBottom: 6,
  },
  sectionTitle: { fontSize: 17, fontWeight: '700', flexShrink: 1 },
  note: { fontSize: 13, lineHeight: 18 },
  tile: { borderWidth: 1, borderRadius: 6, padding: 8, alignItems: 'center', gap: 2, minWidth: 92, flexGrow: 1 },
  tileLabel: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  tileValue: { fontSize: 20, fontWeight: '700' },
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
