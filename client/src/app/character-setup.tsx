// ─── character-setup.tsx ───
// Character Setup, as a modal: name, crest, species, background, alignment, the
// class rows and the spellbook toggle. `?id=` edits a roster character; no id
// makes a new one. Nothing reaches the character before Save. Ported from the
// root character-setup.js.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CharacterCrest } from '@/components/character-crest';
import { FormButton, FormMessage } from '@/components/form-controls';
import { CheckRow, SheetSection, SmallButton, TextBox } from '@/components/sheet-controls';
import {
  ALIGNMENT_NAME_MAX,
  ALIGNMENTS,
  BACKGROUND_NAME_MAX,
  CHAR_ICON_COLORS,
  CHAR_ICON_EMOJIS,
  CHARACTER_NAME_MAX,
  CLASS_NAME_MAX,
  createSetupForm,
  getClassRowSubclass,
  getDuplicateClassIndexes,
  getDuplicateClassMessage,
  getFieldSuggestions,
  getSetupResult,
  getSetupTotalLevelText,
  parseClassRowLevel,
  SPECIES_NAME_MAX,
  type SetupForm,
} from '@/core/character-setup.ts';
import { createBlankClassEntry, type CharacterMeta, type ClassEntry } from '@/core/character.ts';
import { canSelectCharacter } from '@/core/roster.ts';
import { useAppStore } from '@/state/app-store';
import { createCharacterFromSetup, saveCharacterSetup } from '@/state/character-edits';
import { getGameData } from '@/state/game-data';
import { usePalette } from '@/theme/palette';

const MAX_SUGGESTIONS = 8; // names offered under a focused field

// Leaves the modal, or goes home when it was opened straight from an address.
function closeSetup(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The setup route.
export default function CharacterSetupScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isLoaded = useAppStore(state => state.isLoaded);
  const slot = useAppStore(state => (id ? state.characters[id] : undefined));
  if (!isLoaded) return <SetupFrame title="Character Setup" />;
  if (id && !slot) {
    return (
      <SetupFrame title="Character Setup">
        <FormMessage text="That character isn’t in your roster." />
        <FormButton label="Back" onPress={closeSetup} />
      </SetupFrame>
    );
  }
  // Keyed by id, so the form starts over for another character.
  return <SetupFormView key={id ?? 'new'} current={slot?.character ?? null} />;
}

function SetupFrame({ title, children }: { title: string; children?: React.ReactNode }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={[styles.page, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function SetupFormView({ current }: { current: CharacterMeta | null }) {
  const data = getGameData();
  const [form, setForm] = useState<SetupForm>(() => createSetupForm(current));
  const update = (patch: Partial<SetupForm>) => setForm(f => ({ ...f, ...patch }));
  const setRow = (index: number, patch: Partial<ClassEntry>) =>
    setForm(f => ({ ...f, classLevels: f.classLevels.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));
  const duplicateMessage = getDuplicateClassMessage(form.classLevels);

  const save = () => {
    if (duplicateMessage) return;
    const result = getSetupResult(data, form, current);
    if (current) {
      saveCharacterSetup(current.id, result);
      closeSetup();
      return;
    }
    const newId = createCharacterFromSetup(result);
    // A GM's new character joins the roster without coming into play.
    if (canSelectCharacter(useAppStore.getState())) {
      router.replace({ pathname: '/character/[id]', params: { id: newId } });
    } else {
      closeSetup();
    }
  };

  return (
    <SetupFrame title={current ? 'Character Setup' : 'New Character'}>
      <TextBox
        label="Name"
        value={form.name}
        maxLength={CHARACTER_NAME_MAX}
        placeholder="Unnamed Hero"
        onChangeText={name => update({ name })}
      />
      <CrestPicker form={form} onChange={icon => update({ icon })} />
      <SuggestionField
        label="Species"
        value={form.race}
        maxLength={SPECIES_NAME_MAX}
        options={data.species.map(s => s.name)}
        onChange={race => update({ race })}
      />
      <SuggestionField
        label="Background"
        value={form.background}
        maxLength={BACKGROUND_NAME_MAX}
        options={data.backgrounds.map(b => b.name)}
        onChange={background => update({ background })}
      />
      <SuggestionField
        label="Alignment"
        value={form.alignment}
        maxLength={ALIGNMENT_NAME_MAX}
        options={ALIGNMENTS}
        onChange={alignment => update({ alignment })}
      />

      <SheetSection
        title="Classes"
        action={
          <SmallButton
            label="+ Add class"
            onPress={() => update({ classLevels: [...form.classLevels, createBlankClassEntry()] })}
          />
        }
      >
        {form.classLevels.length ? null : (
          <TextBox
            label="Level"
            value={form.levelText}
            keyboardType="number-pad"
            inputMode="numeric"
            onChangeText={levelText => update({ levelText })}
          />
        )}
        <ClassRows
          rows={form.classLevels}
          onChange={setRow}
          onRemove={index => update({ classLevels: form.classLevels.filter((_, i) => i !== index) })}
        />
        <FormMessage text={getSetupTotalLevelText(form.classLevels)} kind="notice" />
        <FormMessage text={duplicateMessage} kind="error" />
      </SheetSection>

      <CheckRow
        label="Use the spellbook"
        isChecked={form.spellsEnabled}
        onToggle={() => update({ spellsEnabled: !form.spellsEnabled })}
      />
      <View style={styles.actions}>
        <FormButton label="Cancel" onPress={closeSetup} />
        <FormButton
          label={current ? 'Save' : 'Create'}
          variant="primary"
          isDisabled={!!duplicateMessage}
          onPress={save}
        />
      </View>
    </SetupFrame>
  );
}

// ─── CLASS ROWS ───

type ClassRowsProps = {
  rows: ClassEntry[];
  onChange: (index: number, patch: Partial<ClassEntry>) => void;
  onRemove: (index: number) => void;
};

function ClassRows({ rows, onChange, onRemove }: ClassRowsProps) {
  const palette = usePalette();
  const data = getGameData();
  const duplicates = getDuplicateClassIndexes(rows);
  return (
    <>
      {rows.map((row, index) => {
        const subclass = getClassRowSubclass(data, row);
        return (
          <View
            key={index}
            style={[styles.classRow, { borderColor: duplicates.has(index) ? palette.danger : palette.border }]}
          >
            <SuggestionField
              label="Class"
              value={row.name}
              maxLength={CLASS_NAME_MAX}
              options={data.classes.map(c => c.name)}
              onChange={name => onChange(index, { name })}
            />
            <LevelBox level={row.level} onChange={level => onChange(index, { level })} />
            {subclass.isShown ? (
              <SuggestionField
                label="Subclass"
                value={row.subclass}
                maxLength={CLASS_NAME_MAX}
                options={subclass.options}
                onChange={value => onChange(index, { subclass: value })}
              />
            ) : null}
            <SmallButton label="Remove class" onPress={() => onRemove(index)} />
          </View>
        );
      })}
    </>
  );
}

// A class row's level. The typed text stays until the box loses focus; the row
// keeps the clamped number throughout.
function LevelBox({ level, onChange }: { level: number; onChange: (level: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextBox
      label="Level"
      value={draft ?? String(level)}
      keyboardType="number-pad"
      inputMode="numeric"
      onFocus={() => setDraft(String(level))}
      onBlur={() => setDraft(null)}
      onChangeText={text => {
        setDraft(text);
        onChange(parseClassRowLevel(text));
      }}
    />
  );
}

// ─── FIELDS ───

type SuggestionFieldProps = {
  label: string;
  value: string;
  maxLength: number;
  options: readonly string[];
  onChange: (value: string) => void;
};

// A free-text field offering the known names that match while it has focus;
// anything typed is kept, so homebrew names work too.
function SuggestionField({ label, value, maxLength, options, onChange }: SuggestionFieldProps) {
  const palette = usePalette();
  const [isFocused, setFocused] = useState(false);
  const suggestions = isFocused ? getFieldSuggestions(options, value).slice(0, MAX_SUGGESTIONS) : [];
  return (
    <View style={styles.suggestionField}>
      <TextBox
        label={label}
        value={value}
        maxLength={maxLength}
        autoCorrect={false}
        onChangeText={onChange}
        onFocus={() => setFocused(true)}
        // Late enough that a tap on a suggestion lands first.
        onBlur={() => setTimeout(() => setFocused(false), 150)}
      />
      {suggestions.length ? (
        <View style={styles.suggestions}>
          {suggestions.map(name => (
            <Pressable
              key={name}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${name}`}
              onPress={() => onChange(name)}
              style={({ pressed }) => [
                styles.suggestion,
                {
                  borderColor: name === value ? palette.accent : palette.border2,
                  backgroundColor: palette.surface,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text style={{ color: palette.text }}>{name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

// The crest: an emoji (or none, for the name's initial) and a colour (or none, for the accent).
function CrestPicker({ form, onChange }: { form: SetupForm; onChange: (icon: SetupForm['icon']) => void }) {
  const palette = usePalette();
  const swatch = (color: string) => color || palette.accent;
  return (
    <View style={styles.crestPicker}>
      <View style={styles.crestHead}>
        <CharacterCrest icon={form.icon} name={form.name} size={56} />
        <Text style={[styles.label, { color: palette.textDim }]}>Crest</Text>
      </View>
      <View style={styles.wrap} accessibilityLabel="Crest emoji">
        {['', ...CHAR_ICON_EMOJIS].map(emoji => (
          <Pressable
            key={emoji || 'initial'}
            accessibilityRole="button"
            accessibilityLabel={emoji ? `Emoji ${emoji}` : 'Name initial'}
            accessibilityState={{ selected: form.icon.emoji === emoji }}
            onPress={() => onChange({ ...form.icon, emoji })}
            style={[
              styles.emoji,
              {
                borderColor: form.icon.emoji === emoji ? palette.accent : palette.border,
                backgroundColor: palette.surface,
              },
            ]}
          >
            <Text style={[styles.emojiText, { color: palette.text }]}>{emoji || 'Aa'}</Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.wrap} accessibilityLabel="Crest colour">
        {['', ...CHAR_ICON_COLORS].map(color => (
          <Pressable
            key={color || 'accent'}
            accessibilityRole="button"
            accessibilityLabel={color ? `Colour ${color}` : 'Theme colour'}
            accessibilityState={{ selected: form.icon.color === color }}
            onPress={() => onChange({ ...form.icon, color })}
            style={[
              styles.swatch,
              {
                backgroundColor: swatch(color),
                borderColor: form.icon.color === color ? palette.text : palette.border,
              },
            ]}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center', padding: 12 },
  page: { width: '100%', maxWidth: 640, padding: 18, borderWidth: 1, borderRadius: 6, gap: 14 },
  title: { fontSize: 22, fontWeight: '700' },
  label: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  classRow: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8 },
  suggestionField: { gap: 6 },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  suggestion: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  crestPicker: { gap: 8 },
  crestHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  emoji: { width: 40, height: 40, borderWidth: 1, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  emojiText: { fontSize: 20 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  pressed: { opacity: 0.7 },
});
