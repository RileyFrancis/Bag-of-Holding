// ─── form-controls.tsx ───
// The small set of form pieces the account screens share: a panel screen, labelled
// fields, buttons and a message line, all coloured from the palette.
import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { usePalette } from '@/theme/palette';

type PanelScreenProps = { title: string; children: ReactNode };

// A titled panel on the page ground, scrolling when the keyboard or a small screen needs it.
export function PanelScreen({ title, children }: PanelScreenProps) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

type FormFieldProps = TextInputProps & { label: string };

// A labelled text input.
export function FormField({ label, style, ...inputProps }: FormFieldProps) {
  const palette = usePalette();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: palette.textDim }]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={palette.textDim}
        style={[
          styles.input,
          { backgroundColor: palette.field, borderColor: palette.border, color: palette.text },
          style,
        ]}
        {...inputProps}
      />
    </View>
  );
}

type FormButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'plain' | 'danger' | 'link';
  isDisabled?: boolean;
};

// A button; `link` draws it as inline text.
export function FormButton({ label, onPress, variant = 'plain', isDisabled = false }: FormButtonProps) {
  const palette = usePalette();
  const fill = { primary: palette.accent, danger: palette.danger, plain: palette.surface, link: 'transparent' }[
    variant
  ];
  const ink = { primary: palette.onAccent, danger: palette.onAccent, plain: palette.text, link: palette.accent }[
    variant
  ];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        variant === 'link' ? styles.link : styles.button,
        { backgroundColor: fill, borderColor: variant === 'plain' ? palette.border2 : fill },
        (pressed || isDisabled) && styles.dimmed,
      ]}
    >
      <Text style={[styles.buttonText, { color: ink }, variant === 'link' && styles.linkText]}>{label}</Text>
    </Pressable>
  );
}

type FormMessageProps = { text: string; kind?: 'error' | 'notice' | 'note' };

// One line of feedback under a form; renders nothing when `text` is empty.
export function FormMessage({ text, kind = 'note' }: FormMessageProps) {
  const palette = usePalette();
  if (!text) return null;
  const color = { error: palette.danger, notice: palette.accent, note: palette.textDim }[kind];
  return (
    <Text style={[styles.message, { color }]} accessibilityLiveRegion={kind === 'error' ? 'polite' : 'none'}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  panel: { width: '100%', maxWidth: 440, padding: 24, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  field: { gap: 4 },
  label: { fontSize: 13, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16 },
  button: { borderWidth: 1, borderRadius: 4, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center' },
  link: { paddingVertical: 4 },
  buttonText: { fontSize: 15, fontWeight: '600' },
  linkText: { fontWeight: '500', textDecorationLine: 'underline' },
  dimmed: { opacity: 0.6 },
  message: { fontSize: 13, lineHeight: 19 },
});
