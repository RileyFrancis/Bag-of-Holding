// ─── item-editor.tsx ───
// The item editor, as a modal: name, rarity, description, tags, folder, cost,
// damage, image, source, the stack and container switches, and the shape.
// `?id=` edits one of the character's own items; `?copy=` starts a new one from
// any item; neither starts blank. Nothing changes before Save. Ported from the
// root modals.js item editor.
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { FormButton, FormMessage } from '@/components/form-controls';
import { ShapePreview } from '@/components/item-visuals';
import { ShapePainter } from '@/components/shape-painter';
import { CheckRow, ChoiceChip, SheetSection, TextBox } from '@/components/sheet-controls';
import { RARITY_LABELS, RARITY_ORDER } from '@/core/constants.ts';
import { COIN_DENOMS } from '@/core/cost.ts';
import { getExplicitFolderId, UNFILED_ID } from '@/core/item-browse.ts';
import {
  DAMAGE_TYPES,
  getFormUnitWeightText,
  getItemForm,
  getPainterResult,
  type ItemForm,
} from '@/core/item-editor.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import { useAppStore } from '@/state/app-store';
import { getItemTemplates } from '@/state/game-data';
import { isCustomTemplate, saveCustomItem } from '@/state/inventory-edits';
import { usePalette } from '@/theme/palette';

const NAME_MAX = 60; // characters, as the root's field allows

// Leaves the modal, or goes home when it was opened straight from an address.
function closeEditor(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The editor route.
export default function ItemEditorScreen() {
  const { id, copy } = useLocalSearchParams<{ id?: string; copy?: string }>();
  const isLoaded = useAppStore(state => state.isLoaded);
  const db = useAppStore(state => state.db);
  if (!isLoaded) return <EditorFrame title="Item" />;

  const templates = getItemTemplates(db);
  const editing = id && isCustomTemplate(db, id) ? (db[id] as ItemTemplate) : null;
  const source = copy ? templates[copy] : null;
  if ((id && !editing) || (copy && (!source || source.abstract))) {
    return (
      <EditorFrame title="Item">
        <FormMessage text={id ? 'Only your own items can be edited.' : 'That item isn’t in the list.'} />
        <FormButton label="Back" onPress={closeEditor} />
      </EditorFrame>
    );
  }
  let form = getItemForm(editing ?? source ?? null);
  if (source) form = { ...form, name: `${source.name} (Copy)`.slice(0, NAME_MAX), source: 'HB' };
  // Keyed, so the form starts over for another item.
  return <EditorForm key={id ?? copy ?? 'new'} initial={form} templateId={editing ? editing.id : null} />;
}

function EditorFrame({ title, children }: { title: string; children?: ReactNode }) {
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

type EditorFormProps = { initial: ItemForm; templateId: string | null };

// The form itself; Save writes the item and files it.
function EditorForm({ initial, templateId }: EditorFormProps) {
  const palette = usePalette();
  const folders = useAppStore(state => state.inventoryPrefs.folders);
  const [form, setForm] = useState(initial);
  const [folderId, setFolderId] = useState<string | null>(() =>
    templateId ? getExplicitFolderId(folders, templateId) : null,
  );
  const [isPainting, setPainting] = useState(false);
  const [error, setError] = useState('');
  const update = (change: Partial<ItemForm>) => setForm({ ...form, ...change });
  const color = palette.rarity[form.rarity];
  const shapeResult = getPainterResult(form.shape);

  const save = () => {
    const saved = saveCustomItem(form, templateId, folderId);
    if ('error' in saved) setError(saved.error);
    else closeEditor();
  };

  return (
    <EditorFrame title={templateId ? 'Edit Item' : 'New Item'}>
      <TextBox label="Name *" value={form.name} maxLength={NAME_MAX} onChangeText={name => update({ name })} />
      <ChipField label="Rarity">
        {RARITY_ORDER.map(rarity => (
          <ChoiceChip
            key={rarity}
            label={RARITY_LABELS[rarity]}
            isSelected={form.rarity === rarity}
            onPress={() => update({ rarity })}
          />
        ))}
      </ChipField>
      <TextBox
        label="Description"
        value={form.description}
        multiline
        onChangeText={description => update({ description })}
      />
      <TextBox
        label="Tags (comma separated)"
        value={form.tags}
        placeholder="weapon, melee, …"
        autoCapitalize="none"
        onChangeText={tags => update({ tags })}
      />
      <ChipField label="Folder">
        <ChoiceChip label="Automatic" isSelected={folderId === null} onPress={() => setFolderId(null)} />
        {folders.folders.map(folder => (
          <ChoiceChip
            key={folder.id}
            label={folder.name}
            isSelected={folderId === folder.id}
            onPress={() => setFolderId(folder.id)}
          />
        ))}
        <ChoiceChip label="Unfiled" isSelected={folderId === UNFILED_ID} onPress={() => setFolderId(UNFILED_ID)} />
      </ChipField>
      <View style={styles.row}>
        {COIN_DENOMS.map(denom => (
          <TextBox
            key={denom}
            label={denom.toUpperCase()}
            value={form.cost[denom]}
            keyboardType="number-pad"
            inputMode="numeric"
            selectTextOnFocus
            style={styles.coinInput}
            onChangeText={text => update({ cost: { ...form.cost, [denom]: text } })}
          />
        ))}
      </View>
      <TextBox
        label="Damage (optional)"
        value={form.damage}
        placeholder="e.g. 1d8, 2d6+3"
        autoCapitalize="none"
        onChangeText={damage => update({ damage })}
      />
      <ChipField label="Damage type">
        <ChoiceChip label="None" isSelected={!form.damageType} onPress={() => update({ damageType: '' })} />
        {DAMAGE_TYPES.map(type => (
          <ChoiceChip
            key={type}
            label={type[0].toUpperCase() + type.slice(1)}
            isSelected={form.damageType === type}
            onPress={() => update({ damageType: type })}
          />
        ))}
      </ChipField>
      <TextBox
        label="Image URL (optional)"
        value={form.image}
        placeholder="https://…"
        autoCapitalize="none"
        keyboardType="url"
        onChangeText={image => update({ image })}
      />
      <TextBox
        label="Source"
        value={form.source}
        placeholder="PHB, DMG, HB, …"
        onChangeText={source => update({ source })}
      />
      <ItemSwitches form={form} onChange={update} />
      {form.isStackable ? null : (
        <SheetSection title="Shape">
          <View style={styles.shapeRow}>
            <ShapePreview shape={form.shape} color={color} cellSize={12} />
            <Text style={{ color: palette.text }}>
              Weight: {shapeResult.weight} lb · {shapeResult.size}
            </Text>
            <FormButton label="Edit Shape" onPress={() => setPainting(true)} />
          </View>
        </SheetSection>
      )}
      <FormMessage kind="error" text={error} />
      <View style={styles.row}>
        <FormButton label="Save Item" variant="primary" onPress={save} />
        <FormButton label="Cancel" onPress={closeEditor} />
      </View>
      {isPainting ? (
        <ShapePainter
          shape={form.shape}
          color={color}
          onClose={() => setPainting(false)}
          onDone={shape => {
            update({ shape });
            setPainting(false);
          }}
        />
      ) : null}
    </EditorFrame>
  );
}

type ItemSwitchesProps = { form: ItemForm; onChange: (change: Partial<ItemForm>) => void };

// Stackable (with its stack size), attunement, and container (with its size).
function ItemSwitches({ form, onChange }: ItemSwitchesProps) {
  const palette = usePalette();
  return (
    <View style={styles.switches}>
      <CheckRow
        label="Stackable (several fit in one cell)"
        isChecked={form.isStackable}
        onToggle={() => onChange({ isStackable: !form.isStackable })}
      />
      {form.isStackable ? (
        <View style={styles.indent}>
          <TextBox
            label="Stack size: items per cell"
            value={form.stackSize}
            keyboardType="number-pad"
            inputMode="numeric"
            onChangeText={stackSize => onChange({ stackSize })}
          />
          <Text style={{ color: palette.textDim }}>
            Each weighs {getFormUnitWeightText(form.stackSize)} lb (a full stack = 1 lb = 1 cell)
          </Text>
        </View>
      ) : null}
      <CheckRow
        label="Requires Attunement"
        isChecked={form.attunement}
        onToggle={() => onChange({ attunement: !form.attunement })}
      />
      <CheckRow
        label="Is a Container (has internal storage)"
        isChecked={form.isContainer}
        onToggle={() => onChange({ isContainer: !form.isContainer })}
      />
      {form.isContainer ? (
        <View style={[styles.row, styles.indent]}>
          <TextBox
            label="Internal columns"
            value={form.containerCols}
            keyboardType="number-pad"
            inputMode="numeric"
            style={styles.sizeInput}
            onChangeText={containerCols => onChange({ containerCols })}
          />
          <TextBox
            label="Internal rows"
            value={form.containerRows}
            keyboardType="number-pad"
            inputMode="numeric"
            style={styles.sizeInput}
            onChangeText={containerRows => onChange({ containerRows })}
          />
        </View>
      ) : null}
    </View>
  );
}

function ChipField({ label, children }: { label: string; children: ReactNode }) {
  const palette = usePalette();
  return (
    <View style={styles.chipField}>
      <Text style={[styles.label, { color: palette.textDim }]}>{label}</Text>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center', padding: 16 },
  page: { width: '100%', maxWidth: 560, padding: 20, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  coinInput: { width: 64 },
  sizeInput: { width: 96 },
  switches: { gap: 6 },
  indent: { paddingLeft: 24, gap: 4 },
  shapeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  chipField: { gap: 6 },
  label: { fontSize: 12, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
