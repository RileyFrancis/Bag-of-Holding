// ─── homebrew-editor.tsx ───
// The homebrew editor, as a modal: which kind to make, then its form beside a live
// preview (one at a time on a phone). `?id=` edits an entry, `?kind=` starts a new one
// of that kind, and neither asks. Nothing changes before Save, and leaving with edits
// asks first. Ported from the root homebrew-editor.js.
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FormButton, FormMessage } from '@/components/form-controls';
import { HomebrewForm, type HomebrewFormJump } from '@/components/homebrew-form';
import { HomebrewPreviewPane } from '@/components/homebrew-preview';
import { ChoiceChip } from '@/components/sheet-controls';
import type { ViewInstance } from '@/components/tag-editor';
import { HOMEBREW_KINDS, type HomebrewKind } from '@/core/constants.ts';
import {
  createHomebrewValues,
  getHomebrewClassNames,
  getHomebrewFields,
  getHomebrewSaveResult,
  HOMEBREW_KIND_BLURBS,
} from '@/core/homebrew-forms.ts';
import { PREVIEW_START_LEVEL, type TagFieldProblem } from '@/core/homebrew-preview.ts';
import { getHomebrewKindLabel } from '@/core/homebrew-tree.ts';
import type { HomebrewEntry } from '@/core/homebrew.ts';
import type { UnknownRecord } from '@/core/untyped.ts';
import { useAppStore } from '@/state/app-store';
import { getGameData, getRefIndex } from '@/state/game-data';
import { removeHomebrewEntry, saveHomebrewEntry } from '@/state/homebrew-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';

const TWO_COLUMN_WIDTH = 1000; // px, from which the form and preview sit side by side
const PREVIEW_DELAY_MS = 150; // after the last edit
const REVEAL_MARGIN = 40; // px left above a field scrolled to
const REVEAL_DELAY_MS = 60; // lets the form take its place on screen before it is measured
const DISCARD_MESSAGE = 'Discard this homebrew? What you have filled in will be lost.';

// Leaves the modal, or goes home when it was opened straight from an address.
function closeEditor(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

function getKind(value: string | undefined): HomebrewKind | null {
  return HOMEBREW_KINDS.find(kind => kind.id === value)?.id ?? null;
}

// The editor route.
export default function HomebrewEditorScreen() {
  const params = useLocalSearchParams<{ id?: string; kind?: string }>();
  const isLoaded = useAppStore(state => state.isLoaded);
  const entry = useAppStore(state => (params.id ? state.homebrew.entries[params.id] : undefined));
  const [pickedKind, setPickedKind] = useState<HomebrewKind | null>(() => getKind(params.kind));
  // The entry as it was opened: one deleted or synced from elsewhere doesn't take the form away.
  const [opened, setOpened] = useState<HomebrewEntry | null>(null);
  if (entry && opened?.id !== entry.id) setOpened(entry);

  if (!isLoaded) return <EditorFrame title="Homebrew" />;
  if (params.id) {
    const editing = opened?.id === params.id ? opened : null;
    const kind = getKind(editing?.kind);
    if (editing && kind) return <EntryEditor key={editing.id} kind={kind} entry={editing} onBack={null} />;
    return (
      <EditorFrame title="Homebrew">
        <FormMessage text="That homebrew isn’t in your account any more." />
        <FormButton label="Back" onPress={closeEditor} />
      </EditorFrame>
    );
  }
  if (pickedKind) return <EntryEditor kind={pickedKind} entry={null} onBack={() => setPickedKind(null)} />;
  return <KindPicker onPick={setPickedKind} />;
}

function EditorFrame({ title, children }: { title: string; children?: ReactNode }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <ScrollView contentContainerStyle={styles.frameScroll}>
        <View style={[styles.frame, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

// What to make.
function KindPicker({ onPick }: { onPick: (kind: HomebrewKind) => void }) {
  const palette = usePalette();
  return (
    <EditorFrame title="New Homebrew">
      <View style={styles.kinds}>
        {HOMEBREW_KINDS.map(kind => (
          <Pressable
            key={kind.id}
            accessibilityRole="button"
            onPress={() => onPick(kind.id)}
            style={({ pressed }) => [
              styles.kind,
              { backgroundColor: palette.surface, borderColor: palette.border },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.kindName, { color: palette.text }]}>{kind.label}</Text>
            <Text style={{ color: palette.textDim }}>{HOMEBREW_KIND_BLURBS[kind.id]}</Text>
          </Pressable>
        ))}
      </View>
      <FormButton label="Cancel" onPress={closeEditor} />
    </EditorFrame>
  );
}

// ─── ONE ENTRY ───

type EntryEditorProps = {
  kind: HomebrewKind;
  // Null for a new one.
  entry: HomebrewEntry | null;
  // Back to the kind picker; null when there was none.
  onBack: (() => void) | null;
};

function EntryEditor({ kind, entry, onBack }: EntryEditorProps) {
  const palette = usePalette();
  const isWide = useWindowDimensions().width >= TWO_COLUMN_WIDTH;
  const db = useAppStore(state => state.db);
  const homebrew = useAppStore(state => state.homebrew);
  const refs = getRefIndex(db);
  const fields = getHomebrewFields(kind, getHomebrewClassNames(getGameData(), homebrew));

  const [values, setValues] = useState(() => createHomebrewValues(fields, entry));
  const [isDirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [view, setView] = useState<'form' | 'preview'>('form');
  const [jump, setJump] = useState<HomebrewFormJump | null>(null);
  // The preview's sample character.
  const [level, setLevel] = useState(PREVIEW_START_LEVEL);
  const [picks, setPicks] = useState<UnknownRecord>({});
  const previewValues = useDelayedValue(values, PREVIEW_DELAY_MS);
  const { scrollRef, noteScroll, reveal } = useReveal();

  // Holds the screen while there is something to lose, however it is left.
  const stopHolding = usePreventRemove(isDirty, ({ repeat }) => {
    void confirmAction(DISCARD_MESSAGE, 'Discard').then(isDiscarded => {
      if (!isDiscarded) return;
      setDirty(false);
      repeat();
    });
  });
  const leave = () => {
    setDirty(false);
    stopHolding();
    closeEditor();
  };

  const change = (key: string, value: unknown) => {
    setValues(current => ({ ...current, [key]: value }));
    setDirty(true);
    setError('');
  };
  const save = () => {
    const result = getHomebrewSaveResult(kind, fields, values);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    saveHomebrewEntry(entry?.id ?? null, kind, result.data);
    leave();
  };
  const remove = async () => {
    if (!entry || !(await confirmAction(`Delete “${entry.name}”?\n\nThis cannot be undone.`, 'Delete'))) return;
    removeHomebrewEntry(entry.id);
    leave();
  };
  const goBack = async () => {
    if (!isDirty || (await confirmAction(DISCARD_MESSAGE, 'Discard'))) onBack?.();
  };
  const showProblem = (problem: TagFieldProblem) => {
    setView('form');
    setJump({ place: problem.place, ordinal: problem.ordinal, token: (jump?.token ?? 0) + 1 });
  };

  const label = getHomebrewKindLabel(kind);
  const isFormShown = isWide || view === 'form';
  const isPreviewShown = isWide || view === 'preview';
  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <View style={[styles.editor, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <View style={styles.bar}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            {`${entry ? 'Edit' : 'New'} ${label}`}
          </Text>
          {isWide ? null : (
            <View style={styles.views}>
              <ChoiceChip label="Form" isSelected={view === 'form'} onPress={() => setView('form')} />
              <ChoiceChip label="Preview" isSelected={view === 'preview'} onPress={() => setView('preview')} />
            </View>
          )}
        </View>
        <View style={styles.columns}>
          {/* Hidden, never unmounted, so each description keeps its undo. */}
          <ScrollView
            ref={scrollRef}
            style={[styles.column, !isFormShown && styles.hidden]}
            contentContainerStyle={styles.columnContent}
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            scrollEventThrottle={32}
            onScroll={noteScroll}
          >
            <HomebrewForm fields={fields} values={values} refs={refs} onChange={change} jump={jump} onReveal={reveal} />
          </ScrollView>
          {isPreviewShown ? (
            <ScrollView
              style={[styles.column, isWide && styles.previewColumn, isWide && { borderLeftColor: palette.border }]}
              contentContainerStyle={styles.columnContent}
            >
              <HomebrewPreviewPane
                kind={kind}
                values={previewValues}
                refs={refs}
                level={level}
                picks={picks}
                onLevel={setLevel}
                onPicks={setPicks}
                onProblem={showProblem}
              />
            </ScrollView>
          ) : null}
        </View>
        <FormMessage kind="error" text={error} />
        <View style={styles.bar}>
          {entry ? <FormButton label="Delete" variant="danger" onPress={() => void remove()} /> : null}
          {onBack ? <FormButton label="Back" onPress={() => void goBack()} /> : null}
          <View style={styles.spacer} />
          <FormButton label="Cancel" onPress={closeEditor} />
          <FormButton label={entry ? 'Save Changes' : `Create ${label}`} variant="primary" onPress={save} />
        </View>
      </View>
    </SafeAreaView>
  );
}

// ─── HOOKS ───

// `value` as it was once it stopped changing for a while.
function useDelayedValue<T>(value: T, delay: number): T {
  const [delayed, setDelayed] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return delayed;
}

// Scrolls the form to one of its fields.
function useReveal() {
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsetRef = useRef(0);
  const reveal = (view: ViewInstance) => {
    setTimeout(() => {
      const scroller = scrollRef.current;
      const frame = scroller?.getNativeScrollRef() as ViewInstance | null | undefined;
      frame?.measureInWindow((_x, top) =>
        view.measureInWindow((_viewX, viewTop) =>
          scroller?.scrollTo({ y: Math.max(0, offsetRef.current + viewTop - top - REVEAL_MARGIN), animated: true }),
        ),
      );
    }, REVEAL_DELAY_MS);
  };
  const noteScroll = (event: { nativeEvent: { contentOffset: { y: number } } }) => {
    offsetRef.current = event.nativeEvent.contentOffset.y;
  };
  return { scrollRef, noteScroll, reveal };
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  frameScroll: { flexGrow: 1, alignItems: 'center', padding: 16 },
  frame: { width: '100%', maxWidth: 560, padding: 20, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700', flexGrow: 1 },
  kinds: { gap: 8 },
  kind: { borderWidth: 1, borderRadius: 6, padding: 12, gap: 2 },
  kindName: { fontSize: 16, fontWeight: '700' },
  pressed: { opacity: 0.75 },
  editor: {
    flex: 1,
    width: '100%',
    maxWidth: 1280,
    alignSelf: 'center',
    borderWidth: 1,
    borderRadius: 6,
    padding: 14,
    gap: 10,
  },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  views: { flexDirection: 'row', gap: 6 },
  columns: { flex: 1, flexDirection: 'row', gap: 14 },
  column: { flex: 1 },
  columnContent: { paddingBottom: 24, paddingRight: 6 },
  previewColumn: { borderLeftWidth: 1, paddingLeft: 14 },
  hidden: { display: 'none' },
  spacer: { flexGrow: 1 },
});
