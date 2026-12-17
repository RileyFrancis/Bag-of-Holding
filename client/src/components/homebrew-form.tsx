// ─── homebrew-form.tsx ───
// The homebrew editor's form: one control per field spec (core/homebrew-forms.ts), a
// class's features level by level, and a species' traits. Ported from the form
// builder in the root homebrew-editor.js.
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { COIN_DENOMS, normalizeCost } from '@/core/cost.ts';
import {
  createHomebrewPart,
  HOMEBREW_PART_NAME_MAX,
  HOMEBREW_TEXT_MAX,
  type FieldOption,
  type HomebrewField,
  type HomebrewPart,
  type HomebrewValues,
} from '@/core/homebrew-forms.ts';
import type { TagFieldPlace } from '@/core/homebrew-preview.ts';
import type { Rarity, Shape } from '@/core/item-types.ts';
import type { RefIndex } from '@/core/refs.ts';
import { getShapeWeight } from '@/core/shapes.ts';
import { usePalette } from '@/theme/palette';

import { ShapePreview } from './item-visuals';
import { ShapePainter } from './shape-painter';
import { CheckRow, ChoiceChip, SheetNote, SmallButton, TextBox } from './sheet-controls';
import { TagEditor, type TagEditorJump, type ViewInstance } from './tag-editor';

const MAX_LEVEL = 20; // character levels a class progression spans
const PART_PLACEHOLDER = 'What it does. Markdown works; type / for a tag, @ to link something.';
const TEXT_LINE_HEIGHT = 22; // px

// A request to show one chip of one tag field; a new `token` makes it a new request.
export type HomebrewFormJump = TagEditorJump & { place: TagFieldPlace };

type HomebrewFormProps = {
  fields: HomebrewField[];
  values: HomebrewValues;
  refs: RefIndex;
  onChange: (key: string, value: unknown) => void;
  jump: HomebrewFormJump | null;
  onReveal: (view: ViewInstance) => void;
};

// Every field shown for these values, half-width ones sharing a row where they fit.
export function HomebrewForm(props: HomebrewFormProps) {
  const { fields, values } = props;
  return (
    <View style={styles.form}>
      {fields
        .filter(field => field.isShown?.(values) ?? true)
        .map(field => (
          <View key={field.key} style={field.isHalf ? styles.half : styles.full}>
            <FormField {...props} field={field} />
          </View>
        ))}
    </View>
  );
}

function getFieldLabel(field: HomebrewField): string {
  const limit = field.type === 'checks' && field.max ? ` (pick ${field.max})` : '';
  return field.label + (field.isRequired ? ' *' : '') + limit;
}

function getText(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

// ─── FIELDS ───

function FormField(props: HomebrewFormProps & { field: HomebrewField }) {
  const { field, values, refs, onChange, jump, onReveal } = props;
  const label = getFieldLabel(field);
  const value = values[field.key];
  const change = (next: unknown) => onChange(field.key, next);
  switch (field.type) {
    case 'text':
      return (
        <TextBox
          label={label}
          value={getText(value)}
          maxLength={HOMEBREW_TEXT_MAX}
          placeholder={field.placeholder}
          onChangeText={change}
        />
      );
    case 'number':
      return <NumberBoxField label={label} value={value} placeholder={field.placeholder} onChange={change} />;
    case 'textarea':
      return field.hasTags ? (
        <TagEditor
          label={label}
          value={getText(value)}
          placeholder={field.placeholder}
          rows={field.rows}
          refs={refs}
          jump={jump?.place.field === 'description' ? jump : null}
          onReveal={onReveal}
          onChange={change}
        />
      ) : (
        <TextBox
          label={label}
          value={getText(value)}
          placeholder={field.placeholder}
          multiline
          style={{ minHeight: field.rows * TEXT_LINE_HEIGHT + 20 }}
          onChangeText={change}
        />
      );
    case 'select':
      return <SelectField label={label} options={field.options} value={getText(value)} onChange={change} />;
    case 'toggle':
      return <CheckRow label={label} isChecked={!!value} onToggle={() => change(!value)} />;
    case 'checks':
      return (
        <ChecksField
          label={label}
          options={field.options}
          max={field.max}
          picked={Array.isArray(value) ? value : []}
          onChange={change}
        />
      );
    case 'cost':
      return <CostField label={label} value={value} onChange={change} />;
    case 'shape':
      return <ShapeField label={label} shape={value as Shape} rarity={values.rarity as Rarity} onChange={change} />;
    case 'levels':
    case 'traits':
      return <PartsField {...props} field={field} parts={Array.isArray(value) ? value : []} />;
  }
}

function FieldLabel({ text }: { text: string }) {
  const palette = usePalette();
  return <Text style={[styles.label, { color: palette.textDim }]}>{text}</Text>;
}

type NumberBoxFieldProps = {
  label: string;
  value: unknown;
  placeholder?: string;
  onChange: (value: number | '') => void;
};

// A number that may be left blank. What is typed stays until the box is left.
function NumberBoxField({ label, value, placeholder, onChange }: NumberBoxFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <TextBox
      label={label}
      value={draft ?? getText(value)}
      placeholder={placeholder}
      keyboardType="number-pad"
      inputMode="numeric"
      selectTextOnFocus
      onBlur={() => setDraft(null)}
      onChangeText={text => {
        setDraft(text);
        const number = parseInt(text, 10);
        onChange(Number.isFinite(number) ? number : '');
      }}
    />
  );
}

type SelectFieldProps = { label: string; options: FieldOption[]; value: string; onChange: (value: string) => void };

// One of a list, as chips. A saved value the list no longer offers (a homebrew class
// since deleted) is kept rather than silently swapped.
function SelectField({ label, options, value, onChange }: SelectFieldProps) {
  const isUnknown = !!value && !options.some(option => option.value === value);
  const shown = isUnknown ? [{ value, label: value }, ...options] : options;
  return (
    <View style={styles.block}>
      <FieldLabel text={label} />
      <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {shown.map(option => (
          <ChoiceChip
            key={option.value}
            label={option.label}
            isSelected={option.value === value}
            onPress={() => onChange(option.value)}
          />
        ))}
      </View>
    </View>
  );
}

type ChecksFieldProps = {
  label: string;
  options: FieldOption[];
  max?: number;
  picked: string[];
  onChange: (picked: string[]) => void;
};

// Any number of a list, as chips. `max` stops further picks once reached, rather than
// quietly dropping an earlier one, and picks the list no longer offers stay shown.
function ChecksField({ label, options, max, picked, onChange }: ChecksFieldProps) {
  const unknown = picked.filter(value => !options.some(option => option.value === value));
  const shown = [...options, ...unknown.map(value => ({ value, label: value }))];
  const isFull = !!max && picked.length >= max;
  return (
    <View style={styles.block}>
      <FieldLabel text={label} />
      {shown.length ? null : <SheetNote text="Nothing to choose from yet." />}
      <View style={styles.wrap}>
        {shown.map(option => {
          const isPicked = picked.includes(option.value);
          return (
            <ChoiceChip
              key={option.value}
              label={option.label}
              isSelected={isPicked}
              isDisabled={!isPicked && isFull}
              onPress={() =>
                onChange(isPicked ? picked.filter(value => value !== option.value) : [...picked, option.value])
              }
            />
          );
        })}
      </View>
    </View>
  );
}

function CostField({ label, value, onChange }: { label: string; value: unknown; onChange: (value: unknown) => void }) {
  const cost = normalizeCost(value);
  return (
    <View style={styles.block}>
      <FieldLabel text={label} />
      <View style={styles.wrap}>
        {[...COIN_DENOMS].reverse().map(denom => (
          <View key={denom} style={styles.coin}>
            <NumberBoxField
              label={denom.toUpperCase()}
              value={cost[denom]}
              onChange={count => onChange({ ...cost, [denom]: Math.max(0, count || 0) })}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

type ShapeFieldProps = { label: string; shape: Shape; rarity: Rarity; onChange: (shape: Shape) => void };

// The item's shape as a preview, with a way into the shape painter.
function ShapeField({ label, shape, rarity, onChange }: ShapeFieldProps) {
  const palette = usePalette();
  const [isPainting, setPainting] = useState(false);
  const color = palette.rarity[rarity] ?? palette.rarity.common;
  return (
    <View style={styles.block}>
      <FieldLabel text={label} />
      <View style={styles.row}>
        <ShapePreview shape={shape} color={color} cellSize={12} />
        <Text style={{ color: palette.text }}>{getShapeWeight(shape)} lb</Text>
        <SmallButton label="Edit Shape" onPress={() => setPainting(true)} />
      </View>
      {isPainting ? (
        <ShapePainter
          shape={shape}
          color={color}
          onClose={() => setPainting(false)}
          onDone={next => {
            onChange(next);
            setPainting(false);
          }}
        />
      ) : null}
    </View>
  );
}

// ─── FEATURES AND TRAITS ───

type PartsFieldProps = HomebrewFormProps & {
  field: Extract<HomebrewField, { type: 'levels' | 'traits' }>;
  parts: HomebrewPart[];
};

// A class's progression, one band per level, or a species' traits as one list. Both
// are one flat array, each part with its own `level`, grouped only for display.
function PartsField(props: PartsFieldProps) {
  const { field, parts, onChange } = props;
  const palette = usePalette();
  // The part just added, whose name box takes the focus.
  const [newPartId, setNewPartId] = useState<string | null>(null);
  const add = (type: 'feature' | 'trait', level: number) => {
    const part = createHomebrewPart(type, level);
    setNewPartId(part.id);
    onChange(field.key, [...parts, part]);
  };
  const renderPart = (part: HomebrewPart) => (
    <PartCard key={part.id} {...props} part={part} isNew={part.id === newPartId} />
  );

  if (field.type === 'traits') {
    return (
      <View style={styles.block}>
        <FieldLabel text={field.label} />
        {parts.map(renderPart)}
        <View style={styles.row}>
          <SmallButton label="+ Add Trait" onPress={() => add('trait', 1)} />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.block}>
      <FieldLabel text={field.label} />
      {Array.from({ length: MAX_LEVEL }, (_, index) => {
        const level = index + 1;
        const here = parts.filter(part => part.level === level);
        return (
          <View key={level} style={[styles.level, { borderColor: palette.border }]}>
            <View style={styles.row}>
              <Text style={[styles.levelName, { color: here.length ? palette.accent : palette.textDim }]}>
                Level {level}
              </Text>
              <Text style={[styles.levelNote, { color: palette.textDim }]}>
                {`Proficiency +${Math.floor(index / 4) + 2}${here.length ? '' : ' · Nothing new'}`}
              </Text>
              <SmallButton
                label="+ Feature"
                accessibilityLabel={`Add a feature at level ${level}`}
                onPress={() => add('feature', level)}
              />
            </View>
            {here.map(renderPart)}
          </View>
        );
      })}
    </View>
  );
}

type PartCardProps = PartsFieldProps & { part: HomebrewPart; isNew: boolean };

// One feature or trait: its name, its description, and a trait's level or (for a
// class) whether the subclass is chosen there.
function PartCard({ field, parts, part, isNew, refs, onChange, jump, onReveal }: PartCardProps) {
  const palette = usePalette();
  const update = (change: Partial<HomebrewPart>) =>
    onChange(
      field.key,
      parts.map(other => (other === part ? { ...other, ...change } : other)),
    );
  const isTrait = field.type === 'traits';
  const isSubclassLevel = !!part.unlocks?.includes('subclass');
  const isJumpedTo =
    !!jump && jump.place.field === field.key && 'index' in jump.place && parts[jump.place.index] === part;
  return (
    <View style={[styles.part, { borderColor: palette.border2, backgroundColor: palette.surface }]}>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel={isTrait ? 'Trait name' : 'Feature name'}
          value={part.name}
          placeholder="Name"
          placeholderTextColor={palette.textDim}
          maxLength={HOMEBREW_PART_NAME_MAX}
          autoFocus={isNew}
          onChangeText={name => update({ name })}
          style={[
            styles.partName,
            { color: palette.text, backgroundColor: palette.field, borderColor: palette.border },
          ]}
        />
        <SmallButton
          label="✕"
          accessibilityLabel={`Remove ${part.name || 'this one'}`}
          onPress={() =>
            onChange(
              field.key,
              parts.filter(other => other !== part),
            )
          }
        />
      </View>
      {isTrait ? (
        <NumberBoxField
          label="Level it arrives at"
          value={part.level ?? 1}
          onChange={level => update({ level: Math.max(1, Math.min(MAX_LEVEL, level || 1)) })}
        />
      ) : null}
      <TagEditor
        label="Description"
        value={part.description ?? ''}
        placeholder={PART_PLACEHOLDER}
        rows={2}
        refs={refs}
        jump={isJumpedTo ? jump : null}
        onReveal={onReveal}
        onChange={description => update({ description })}
      />
      {field.type === 'levels' && field.hasSubclassToggle ? (
        <CheckRow
          label="The subclass is chosen here"
          isChecked={isSubclassLevel}
          onToggle={() => update({ unlocks: isSubclassLevel ? [] : ['subclass'] })}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  form: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 14 },
  half: { flexBasis: 200, flexGrow: 1, flexShrink: 1 },
  full: { width: '100%' },
  block: { gap: 6 },
  label: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  coin: { width: 72 },
  level: { borderTopWidth: 1, paddingTop: 8, gap: 8 },
  levelName: { fontSize: 15, fontWeight: '700' },
  levelNote: { fontSize: 12, flexGrow: 1 },
  part: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8 },
  partName: {
    flex: 1,
    minWidth: 120,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 15,
    fontWeight: '600',
  },
});
