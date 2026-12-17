// ─── tag-editor.tsx ───
// A homebrew description's editor: one text box where each tag or link shows as a
// ‹label›, with `/` and `@` listing what can go in, and the open chip's fields below.
// Ported from the root tag-editor.js; the editing itself is core/tag-editor.ts. The
// same box runs on phones and the web, so a chip's fields open under the text rather
// than inside it.
import { useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
  type TextInputKeyPressEvent,
} from 'react-native';

import type { RefIndex } from '@/core/refs.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import {
  applyEditorText,
  createEditorHistory,
  createMenuNode,
  getCaretOutsideSpan,
  getEditorDisplay,
  getEditorValue,
  getSelectedDoc,
  getSpanAtCaret,
  getTagMenuItems,
  getTriggerQuery,
  insertEditorNode,
  moveEditorHistory,
  PROSE_ACCEPTS,
  pushEditorStep,
  replaceEditorChip,
  setTagValueAt,
  type ChipNode,
  type EditKind,
  type EditorHistory,
  type EditorSelection,
  type MenuItem,
} from '@/core/tag-editor.ts';
import { parseTagString, type TagDoc } from '@/core/tags.ts';
import { usePalette } from '@/theme/palette';

import { ChoiceChip, SmallButton } from './sheet-controls';
import { RefName, TagFields, TagProblems } from './tag-fields';
import { TagMenuRows, TagPicker, type TagPickerRequest } from './tag-picker';
import { useTagClipboard } from './use-tag-clipboard';

const LINE_HEIGHT = 22; // px
const BOX_PADDING = 10; // px, each side
const CHARACTER_WIDTH = 7.6; // px, an average character at the box's font size
const MAX_LINES = 14; // then the box scrolls
const NARROW_WIDTH = 700; // px, below which a keyboard is likely to cover what is under the box

// Asks the editor to show one of its chips: `ordinal` counts the chips before it, and
// a new `token` makes it a new request.
export type TagEditorJump = { ordinal: number; token: number };

export type ViewInstance = ComponentRef<typeof View>;

type TagEditorProps = {
  label: string;
  // Read when the editor mounts; from then on the editor holds it and reports changes.
  value: string;
  placeholder?: string;
  rows: number;
  refs: RefIndex;
  onChange: (value: string) => void;
  jump?: TagEditorJump | null;
  // Called with the editor's view when it wants scrolling to: it was asked to show a
  // chip, or its menu opened on a small screen.
  onReveal?: (view: ViewInstance) => void;
};

// ─── EDITING STATE ───

type EditorModel = {
  doc: TagDoc;
  selection: EditorSelection;
  // Where the `/` or `@` being typed stands, while the menu is open.
  trigger: number | null;
  // The menu entry Enter would pick, on the web.
  menuIndex: number;
  // The chip whose fields are open, as its place in the document.
  openIndex: number | null;
  history: EditorHistory;
};

// The open chip's place in an edited document; null once it is gone.
function followOpenChip({ doc, openIndex }: EditorModel, next: TagDoc): number | null {
  const index = openIndex === null ? -1 : next.children.indexOf(doc.children[openIndex]);
  return index === -1 ? null : index;
}

// The editor's document, caret, menu and undo, and every edit that can be made to them.
function useTagEditorModel(initialValue: string, refs: RefIndex, onChange: (value: string) => void) {
  const lookUpName: RefNameLookup = (kind, id) => refs.resolveRef(kind, id)?.name ?? null;
  const [model, setModel] = useState<EditorModel>(() => {
    const doc = parseTagString(initialValue);
    return {
      doc,
      selection: { start: 0, end: 0 },
      trigger: null,
      menuIndex: 0,
      openIndex: null,
      history: createEditorHistory(getEditorValue(doc)),
    };
  });
  // A caret the box must take up after a change it didn't make itself. Let go of at
  // once, or it would hold the caret in place while typing goes on.
  const [forcedSelection, setForcedSelection] = useState<EditorSelection | undefined>();
  useEffect(() => {
    if (!forcedSelection) return;
    const timer = setTimeout(() => setForcedSelection(undefined), 0);
    return () => clearTimeout(timer);
  }, [forcedSelection]);

  const display = getEditorDisplay(model.doc, lookUpName);
  const query = model.trigger === null ? null : getTriggerQuery(display, model.trigger, model.selection.end);
  const menuItems = query === null ? null : getTagMenuItems(query, PROSE_ACCEPTS, refs.searchRefs);

  const commit = (doc: TagDoc, selection: EditorSelection, kind: EditKind, change: Partial<EditorModel> = {}) => {
    const value = getEditorValue(doc);
    const step = { value, caret: selection.end };
    setModel({
      trigger: null,
      menuIndex: 0,
      openIndex: followOpenChip(model, doc),
      ...change,
      doc,
      selection,
      history: pushEditorStep(model.history, step, kind, Date.now()),
    });
    onChange(value);
  };

  const insertNode = (item: MenuItem, range: EditorSelection) => {
    const node = createMenuNode(item);
    const inserted = insertEditorNode(model.doc, display, range, node, lookUpName);
    const selection = { start: inserted.caret, end: inserted.caret };
    // A new tag opens, ready to be filled in; a link is complete as it is.
    commit(inserted.doc, selection, 'structure', { openIndex: node.type === 'tag' ? inserted.index : null });
    setForcedSelection(selection);
  };

  return {
    model,
    display,
    query,
    menuItems,
    forcedSelection,

    // The box's new text, as the keyboard or a paste left it.
    changeText(text: string) {
      const change = applyEditorText(model.doc, display, text, model.selection, lookUpName);
      const next = getEditorDisplay(change.doc, lookUpName);
      if (next.text !== text) setForcedSelection(change.selection);
      if (change.doc === model.doc) {
        setModel({ ...model, selection: change.selection, trigger: null });
        return;
      }
      let trigger = change.trigger ?? model.trigger;
      const nextQuery = trigger === null ? null : getTriggerQuery(next, trigger, change.selection.end);
      // Words after a query nothing matches mean the `/` or `@` was only prose.
      const isAbandoned =
        nextQuery !== null &&
        /\s$/.test(nextQuery) &&
        !getTagMenuItems(nextQuery, PROSE_ACCEPTS, refs.searchRefs).length;
      if (nextQuery === null || isAbandoned) trigger = null;
      // A chip gained or lost is an undo step of its own, never part of the typing before it.
      const isTyping = next.text === text && next.spans.length === display.spans.length;
      commit(change.doc, change.selection, isTyping ? 'typing' : 'structure', { trigger });
    },

    // The caret moved. One put inside a label opens its chip and steps back out.
    moveSelection(selection: EditorSelection) {
      const span = selection.start === selection.end ? getSpanAtCaret(display, selection.start) : null;
      if (!span) {
        setModel(current => {
          const isInQuery =
            current.trigger !== null && getTriggerQuery(display, current.trigger, selection.end) !== null;
          return { ...current, selection, trigger: isInQuery ? current.trigger : null };
        });
        return;
      }
      const from = model.selection.end;
      const caret = getCaretOutsideSpan(span, from);
      const isStepped = from === span.start || from === span.end;
      const outside = { start: caret, end: caret };
      setModel({ ...model, selection: outside, trigger: null, openIndex: isStepped ? model.openIndex : span.index });
      setForcedSelection(outside);
    },

    // Puts a menu pick in place of what was typed for it.
    pickMenuItem(item: MenuItem) {
      if (model.trigger !== null) insertNode(item, { start: model.trigger, end: model.selection.end });
    },
    insertAtCaret(item: MenuItem) {
      insertNode(item, model.selection);
    },
    moveMenu(by: -1 | 1) {
      const count = menuItems?.length ?? 0;
      if (count) setModel({ ...model, menuIndex: (model.menuIndex + by + count) % count });
    },
    closeMenu() {
      setModel({ ...model, trigger: null });
    },
    openChip(index: number | null) {
      setModel({ ...model, openIndex: index, trigger: null });
    },

    // Replaces the open chip, or removes it when `node` is null.
    replaceOpenChip(node: ChipNode | null, kind: EditKind) {
      if (model.openIndex === null) return;
      const doc = replaceEditorChip(model.doc, model.openIndex, node);
      const spans = getEditorDisplay(doc, lookUpName).spans;
      const removed = display.spans.find(span => span.index === model.openIndex)?.start ?? 0;
      const caret = node ? (spans.find(span => span.index === model.openIndex)?.end ?? 0) : removed;
      commit(doc, { start: caret, end: caret }, kind, { openIndex: node ? model.openIndex : null });
    },
    removeSelection(selection: EditorSelection) {
      const text = display.text.slice(0, selection.start) + display.text.slice(selection.end);
      const change = applyEditorText(model.doc, display, text, selection, lookUpName);
      commit(change.doc, change.selection, 'structure');
      setForcedSelection(change.selection);
    },
    getSelectedSource(selection: EditorSelection): string {
      return getEditorValue(getSelectedDoc(model.doc, display, selection));
    },

    // Undo (-1) or redo (1).
    stepHistory(by: -1 | 1) {
      const history = moveEditorHistory(model.history, by);
      if (!history) return;
      const step = history.steps[history.at];
      const doc = parseTagString(step.value);
      const isStillChip = model.openIndex !== null && (doc.children[model.openIndex]?.type ?? 'text') !== 'text';
      const caret = Math.min(step.caret, getEditorDisplay(doc, lookUpName).text.length);
      const selection = { start: caret, end: caret };
      setModel({
        doc,
        selection,
        trigger: null,
        menuIndex: 0,
        openIndex: isStillChip ? model.openIndex : null,
        history,
      });
      setForcedSelection(selection);
      onChange(step.value);
    },

    // Replaces everything with tag syntax written by hand.
    setSource(source: string) {
      commit(parseTagString(source), { start: 0, end: 0 }, 'structure', { openIndex: null });
    },
    showChip(ordinal: number) {
      const span = display.spans[ordinal];
      setModel({ ...model, trigger: null, openIndex: span ? span.index : null });
    },
  };
}

type EditorControls = ReturnType<typeof useTagEditorModel>;

// ─── THE EDITOR ───

// The editor for one description. Keep it mounted under a stable key: it reads `value`
// only once, so typing isn't fought by its own reports coming back.
export function TagEditor({ label, value, placeholder, rows, refs, onChange, jump, onReveal }: TagEditorProps) {
  const palette = usePalette();
  const editor = useTagEditorModel(value, refs, onChange);
  const { model, display } = editor;
  const [source, setSource] = useState<string | null>(null); // the raw text, while it is shown
  const [request, setRequest] = useState<TagPickerRequest | null>(null);
  const rootRef = useRef<ViewInstance>(null);
  const inputRef = useRef<TextInputInstance>(null);

  // A jump opens its chip as it arrives, and the form is then told where to scroll.
  const [seenToken, setSeenToken] = useState<number | null>(null);
  if (jump && jump.token !== seenToken) {
    setSeenToken(jump.token);
    setSource(null);
    editor.showChip(jump.ordinal);
  }
  const jumpToken = jump?.token;
  useEffect(() => {
    if (jumpToken !== undefined && rootRef.current) onReveal?.(rootRef.current);
    // Only a new request scrolls, not a new callback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpToken]);
  const isNarrow = useWindowDimensions().width < NARROW_WIDTH;
  const isMenuInTheWay = isNarrow && !!editor.menuItems;
  useEffect(() => {
    if (isMenuInTheWay && rootRef.current) onReveal?.(rootRef.current);
    // Once per opening, not on each letter typed into the query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMenuInTheWay]);

  const toggleSource = () => {
    if (source === null) {
      setSource(getEditorValue(model.doc));
      return;
    }
    if (source !== getEditorValue(model.doc)) editor.setSource(source);
    setSource(null);
  };
  const canUndo = model.history.at > 0;
  const canRedo = model.history.at < model.history.steps.length - 1;

  return (
    <View ref={rootRef} style={styles.root}>
      <View style={styles.bar}>
        <Text style={[styles.label, { color: palette.textDim }]}>{label}</Text>
        {source === null ? (
          <>
            <SmallButton
              label="＋ Tag or link"
              onPress={() =>
                setRequest({
                  title: 'Add a tag or link',
                  accepts: PROSE_ACCEPTS,
                  onPick: item => editor.insertAtCaret(item),
                })
              }
            />
            <SmallButton
              label="↶"
              accessibilityLabel="Undo"
              isDisabled={!canUndo}
              onPress={() => editor.stepHistory(-1)}
            />
            <SmallButton
              label="↷"
              accessibilityLabel="Redo"
              isDisabled={!canRedo}
              onPress={() => editor.stepHistory(1)}
            />
          </>
        ) : null}
        <SmallButton label={source === null ? 'Show source' : 'Show chips'} onPress={toggleSource} />
      </View>
      {source === null ? (
        <>
          <ChipTextBox editor={editor} label={label} placeholder={placeholder} rows={rows} inputRef={inputRef} />
          {editor.menuItems ? (
            <View style={[styles.menu, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
              <TagMenuRows
                items={editor.menuItems}
                emptyText="Nothing matches"
                activeIndex={Platform.OS === 'web' ? model.menuIndex : -1}
                onPick={item => {
                  editor.pickMenuItem(item);
                  inputRef.current?.focus();
                }}
              />
            </View>
          ) : null}
          <ChipRow editor={editor} />
          <OpenChip key={model.openIndex} editor={editor} refs={refs} onAsk={setRequest} />
        </>
      ) : (
        <TextInput
          accessibilityLabel={`${label}, as tag syntax`}
          multiline
          value={source}
          autoCapitalize="none"
          autoCorrect={false}
          textAlignVertical="top"
          onChangeText={text => {
            setSource(text);
            onChange(text);
          }}
          style={[
            styles.box,
            styles.source,
            { minHeight: getBoxHeight(display.text, rows, 0) * 1.5 },
            { color: palette.text, backgroundColor: palette.field, borderColor: palette.border },
          ]}
        />
      )}
      {request ? <TagPicker request={request} refs={refs} onClose={() => setRequest(null)} /> : null}
    </View>
  );
}

// ─── THE TEXT BOX ───

// A height that fits the text, from a rough count of its wrapped lines: a web textarea
// doesn't grow on its own. `width` 0 is not measured yet.
function getBoxHeight(text: string, rows: number, width: number): number {
  const perLine = Math.max(10, Math.floor((width - 2 * BOX_PADDING) / CHARACTER_WIDTH));
  const lines = width
    ? text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
    : 0;
  return Math.min(MAX_LINES, Math.max(rows, lines)) * LINE_HEIGHT + 2 * BOX_PADDING;
}

type ChipTextBoxProps = {
  editor: EditorControls;
  label: string;
  placeholder?: string;
  rows: number;
  inputRef: RefObject<TextInputInstance | null>;
};

// The prose with its labels. On the web the menu and undo answer to the keyboard too.
function ChipTextBox({ editor, label, placeholder, rows, inputRef }: ChipTextBoxProps) {
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const { display, menuItems } = editor;
  useTagClipboard(inputRef, editor.getSelectedSource, editor.removeSelection);

  const handleKey = (event: TextInputKeyPressEvent) => {
    if (Platform.OS !== 'web') return;
    const native = event.nativeEvent as unknown as KeyboardEvent;
    const hasCommandKey = native.ctrlKey || native.metaKey;
    const key = native.key.toLowerCase();
    if (hasCommandKey && (key === 'z' || key === 'y')) {
      event.preventDefault();
      editor.stepHistory(key === 'y' || native.shiftKey ? 1 : -1);
      return;
    }
    if (!menuItems) return;
    if (key === 'escape') {
      event.preventDefault();
      editor.closeMenu();
    } else if (key === 'arrowdown' || key === 'arrowup') {
      event.preventDefault();
      editor.moveMenu(key === 'arrowdown' ? 1 : -1);
    } else if ((key === 'enter' || key === 'tab') && menuItems.length) {
      event.preventDefault();
      editor.pickMenuItem(menuItems[editor.model.menuIndex]);
    }
  };

  return (
    <TextInput
      ref={inputRef}
      accessibilityLabel={label}
      accessibilityHint="Type / for a tag or @ for a link"
      multiline
      value={display.text}
      selection={editor.forcedSelection}
      placeholder={placeholder}
      placeholderTextColor={palette.textDim}
      textAlignVertical="top"
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      onChangeText={editor.changeText}
      onSelectionChange={event => editor.moveSelection(event.nativeEvent.selection)}
      onKeyPress={handleKey}
      style={[
        styles.box,
        { height: getBoxHeight(display.text, rows, width) },
        { color: palette.text, backgroundColor: palette.field, borderColor: palette.border },
      ]}
    />
  );
}

// ─── CHIPS ───

// Every chip in the text, in order; tapping one opens its fields.
function ChipRow({ editor }: { editor: EditorControls }) {
  const { model, display } = editor;
  if (!display.spans.length) return null;
  return (
    <View style={styles.chips}>
      {display.spans.map(span => (
        <ChoiceChip
          key={span.index}
          label={display.text.slice(span.start + 1, span.end - 1)}
          isSelected={span.index === model.openIndex}
          hint="Edits this tag"
          onPress={() => editor.openChip(span.index === model.openIndex ? null : span.index)}
        />
      ))}
    </View>
  );
}

type OpenChipProps = { editor: EditorControls; refs: RefIndex; onAsk: (request: TagPickerRequest) => void };

// The open chip: a tag's fields and problems, what a link points at, or why a broken
// tag doesn't work.
function OpenChip({ editor, refs, onAsk }: OpenChipProps) {
  const palette = usePalette();
  const { doc, openIndex } = editor.model;
  const node = openIndex === null ? undefined : doc.children[openIndex];
  if (!node || node.type === 'text') return null;
  const changeLink = () =>
    onAsk({
      title: 'Link to',
      accepts: { ...PROSE_ACCEPTS, tagType: false },
      onPick: item => editor.replaceOpenChip(createMenuNode(item), 'structure'),
    });
  return (
    <View style={[styles.panel, { borderColor: palette.accentSoft, backgroundColor: palette.panel }]}>
      <View style={styles.bar}>
        <View style={styles.panelTitle}>
          {node.type === 'tag' ? <Text style={[styles.tagName, { color: palette.accent }]}>/{node.name}</Text> : null}
          {node.type === 'ref' ? <RefName node={node} refs={refs} /> : null}
          {node.type === 'invalid' ? (
            <Text style={[styles.tagName, { color: palette.danger }]}>Not a working tag</Text>
          ) : null}
        </View>
        {node.type === 'ref' ? <SmallButton label="Change…" onPress={changeLink} /> : null}
        <SmallButton label="Remove" onPress={() => editor.replaceOpenChip(null, 'structure')} />
        <SmallButton label="Done" isPrimary onPress={() => editor.openChip(null)} />
      </View>
      {node.type === 'tag' ? (
        <>
          <TagFields
            tag={node}
            refs={refs}
            onAsk={onAsk}
            onSet={(path, value) =>
              editor.replaceOpenChip(
                setTagValueAt(node, path, value),
                !value || value.type === 'number' ? 'field' : 'structure',
              )
            }
          />
          <TagProblems tag={node} />
        </>
      ) : null}
      {node.type === 'invalid' ? (
        <Text style={{ color: palette.text }}>
          {node.error}. Show source lets you fix it by hand: {node.raw}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 6 },
  bar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  label: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, flexGrow: 1 },
  box: { borderWidth: 1, borderRadius: 4, padding: BOX_PADDING, fontSize: 15, lineHeight: LINE_HEIGHT },
  source: { fontFamily: 'monospace', fontSize: 13 },
  menu: { borderWidth: 1, borderRadius: 6, padding: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  panel: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 10 },
  panelTitle: { flexGrow: 1, flexShrink: 1 },
  tagName: { fontSize: 15, fontWeight: '700' },
});
