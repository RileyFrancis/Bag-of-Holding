// ─── tag-fields.tsx ───
// A homebrew tag's fields as controls: numbers, options, the thing it links to, and
// lists of nested tags, each with a way to clear it. Ported from the root
// tag-editor-chips.js. Every edit hands back the place and the new value; the tag
// itself is replaced by the editor (core/tag-editor.ts setTagValueAt()).
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import type { RefIndex } from '@/core/refs.ts';
import { REF_KIND_SINGULAR } from '@/core/tag-chips.ts';
import { createMenuNode, getFieldAccepts } from '@/core/tag-editor.ts';
import {
  getTagProblems,
  serializeTagNode,
  TAG_REGISTRY,
  TAG_STAT_TARGETS,
  type RefNode,
  type TagFieldDef,
  type TagNode,
  type TagPath,
  type TagValue,
} from '@/core/tags.ts';
import { usePalette } from '@/theme/palette';

import { ChoiceChip, SmallButton } from './sheet-controls';
import type { TagPickerRequest } from './tag-picker';

type TagFieldsProps = {
  tag: TagNode;
  // Where this tag is inside the one being edited; empty for that one itself.
  path?: TagPath;
  refs: RefIndex;
  // Sets the value at a path, or clears it when undefined.
  onSet: (path: TagPath, value: TagValue | undefined) => void;
  // Asks for a tag or link to put somewhere.
  onAsk: (request: TagPickerRequest) => void;
};

// Every field that applies to the tag.
export function TagFields({ tag, path = [], refs, onSet, onAsk }: TagFieldsProps) {
  const what = tag.fields.what;
  const whatKind = what?.type === 'ref' ? what.kind : '';
  return (
    <View style={styles.fields}>
      {TAG_REGISTRY[tag.name].fields
        .filter(field => !field.onlyFor || field.onlyFor.includes(whatKind))
        .map(field => (
          <TagField
            key={field.name}
            field={field}
            value={tag.fields[field.name]}
            path={[...path, field.name]}
            refs={refs}
            onSet={onSet}
            onAsk={onAsk}
          />
        ))}
    </View>
  );
}

type TagFieldProps = Pick<TagFieldsProps, 'refs' | 'onSet' | 'onAsk'> & {
  field: TagFieldDef;
  value: TagValue | undefined;
  path: TagPath;
};

function TagField(props: TagFieldProps) {
  const { field, value, path, onSet } = props;
  const { type, name } = field;
  if (type.kind === 'list') return <ListField {...props} />;
  if (type.kind === 'number') {
    return (
      <FieldFrame field={field} value={value}>
        <NumberField name={name} value={value} onChange={next => onSet(path, next)} />
      </FieldFrame>
    );
  }
  if (type.kind === 'enum' || type.kind === 'stat') {
    const options = type.kind === 'stat' ? TAG_STAT_TARGETS : type.values.map(id => ({ id, label: id }));
    return (
      <FieldFrame field={field} value={value}>
        <WordField
          options={options}
          value={value}
          isRequired={!!field.isRequired}
          onChange={next => onSet(path, next)}
        />
      </FieldFrame>
    );
  }
  return <SlotField {...props} />;
}

// A field's name over its control, marked while a required one is unfilled.
function FieldFrame({ field, value, children }: { field: TagFieldDef; value: unknown; children: ReactNode }) {
  const palette = usePalette();
  const isMissing = !!field.isRequired && value === undefined;
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: isMissing ? palette.danger : palette.textDim }]}>
        {field.isRequired ? field.name : `${field.name} (optional)`}
      </Text>
      {children}
    </View>
  );
}

// ─── VALUES ───

type NumberFieldProps = {
  name: string;
  value: TagValue | undefined;
  onChange: (value: TagValue | undefined) => void;
};

// A whole number; blank clears the field. What is typed stays until the box is left.
function NumberField({ name, value, onChange }: NumberFieldProps) {
  const palette = usePalette();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = value ? serializeTagNode(value) : '';
  return (
    <TextInput
      accessibilityLabel={name}
      value={draft ?? saved}
      keyboardType="numbers-and-punctuation"
      selectTextOnFocus
      onFocus={() => setDraft(saved)}
      onBlur={() => setDraft(null)}
      onChangeText={text => {
        setDraft(text);
        const number = parseInt(text, 10);
        onChange(Number.isFinite(number) ? { type: 'number', value: number } : undefined);
      }}
      style={[styles.number, { color: palette.text, backgroundColor: palette.field, borderColor: palette.border }]}
    />
  );
}

type WordFieldProps = {
  options: readonly { id: string; label: string }[];
  value: TagValue | undefined;
  isRequired: boolean;
  onChange: (value: TagValue | undefined) => void;
};

// One of a fixed list. Tapping an optional field's choice again clears it.
function WordField({ options, value, isRequired, onChange }: WordFieldProps) {
  const current = value ? String('value' in value ? value.value : serializeTagNode(value)) : null;
  // A value the list doesn't have (typed by hand) stays shown rather than silently changing.
  const isUnknown = current !== null && !options.some(option => option.id === current);
  const shown = isUnknown ? [{ id: current, label: current }, ...options] : options;
  return (
    <View style={styles.wrap}>
      {shown.map(option => (
        <ChoiceChip
          key={option.id}
          label={option.label}
          isSelected={option.id === current}
          onPress={() => {
            if (option.id !== current) onChange({ type: 'word', value: option.id });
            else if (!isRequired) onChange(undefined);
          }}
        />
      ))}
    </View>
  );
}

// One link or tag, or a button to choose it.
function SlotField({ field, value, path, refs, onSet, onAsk }: TagFieldProps) {
  const ask = () =>
    onAsk({
      title: `Choose the ${field.name}`,
      accepts: getFieldAccepts(field.type),
      onPick: item => onSet(path, createMenuNode(item)),
    });
  return (
    <FieldFrame field={field} value={value}>
      {value ? (
        <TagValueCard
          value={value}
          path={path}
          refs={refs}
          onSet={onSet}
          onAsk={onAsk}
          onRemove={() => onSet(path, undefined)}
        />
      ) : (
        <View style={styles.wrap}>
          <SmallButton label={`＋ ${field.name}`} accessibilityLabel={`Choose the ${field.name}`} onPress={ask} />
        </View>
      )}
    </FieldFrame>
  );
}

// Any number of links and tags, with a button to add another.
function ListField({ field, value, path, refs, onSet, onAsk }: TagFieldProps) {
  const items = value?.type === 'list' ? value.items : [];
  const ask = () =>
    onAsk({
      title: `Add to ${field.name}`,
      accepts: getFieldAccepts(field.type),
      onPick: item => onSet([...path, items.length], createMenuNode(item)),
    });
  return (
    <FieldFrame field={field} value={items.length ? value : undefined}>
      {items.map((item, index) => (
        <TagValueCard
          key={index}
          value={item}
          path={[...path, index]}
          refs={refs}
          onSet={onSet}
          onAsk={onAsk}
          onRemove={() => onSet([...path, index], undefined)}
        />
      ))}
      <View style={styles.wrap}>
        <SmallButton label="＋ Add" accessibilityLabel={`Add to ${field.name}`} onPress={ask} />
      </View>
    </FieldFrame>
  );
}

// ─── NESTED VALUES ───

type TagValueCardProps = Pick<TagFieldsProps, 'refs' | 'onSet' | 'onAsk'> & {
  value: TagValue;
  path: TagPath;
  onRemove: () => void;
};

// A value inside a tag: a link by name, a nested tag with its own fields, or, when it
// is the wrong kind for its field, its text.
function TagValueCard({ value, path, refs, onSet, onAsk, onRemove }: TagValueCardProps) {
  const palette = usePalette();
  const isTag = value.type === 'tag';
  const title = isTag ? `/${value.name}` : value.type === 'ref' ? '' : serializeTagNode(value);
  return (
    <View style={[styles.card, { borderColor: palette.border2, backgroundColor: palette.surface }]}>
      <View style={styles.cardHead}>
        {value.type === 'ref' ? (
          <RefName node={value} refs={refs} />
        ) : (
          <Text style={[styles.cardTitle, { color: isTag ? palette.accent : palette.danger }]}>{title}</Text>
        )}
        <SmallButton label="✕" accessibilityLabel="Remove" onPress={onRemove} />
      </View>
      {isTag ? <TagFields tag={value} path={path} refs={refs} onSet={onSet} onAsk={onAsk} /> : null}
    </View>
  );
}

// What a link points at, or its id struck through when nothing enabled has it.
export function RefName({ node, refs }: { node: RefNode; refs: RefIndex }) {
  const palette = usePalette();
  const entry = refs.resolveRef(node.kind, node.id);
  const kind = REF_KIND_SINGULAR[node.kind] ?? node.kind;
  return (
    <View style={styles.refName}>
      <Text
        style={[
          styles.cardTitle,
          { color: entry ? palette.text : palette.danger },
          !entry && { textDecorationLine: 'line-through' },
        ]}
      >
        {entry ? entry.name : node.id}
      </Text>
      <Text style={[styles.label, { color: palette.textDim }]}>{entry ? kind : `${kind} · not found here`}</Text>
    </View>
  );
}

// What is wrong with a tag, or anything inside it.
export function TagProblems({ tag }: { tag: TagNode }) {
  const palette = usePalette();
  return getTagProblems(tag).map((problem, index) => (
    <Text key={index} style={[styles.problem, { color: palette.danger }]}>
      {problem.message}
    </Text>
  ));
}

const styles = StyleSheet.create({
  fields: { gap: 10 },
  field: { gap: 4 },
  label: { fontSize: 12, fontWeight: '600' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  number: {
    alignSelf: 'flex-start',
    width: 88,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 15,
  },
  card: { borderWidth: 1, borderRadius: 6, padding: 8, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  refName: { flexShrink: 1 },
  problem: { fontSize: 12 },
});
