// ─── equipment-panel.tsx ───
// What the character wears and wields, and their coin purse. Each equip slot is
// a card; a tap picks what goes in it. The slot layout (sections, labels, which
// slots show, side-by-side rows, attunement-only slots) is the character's own
// and saved with them. Ported from the root equipment.js.
import { Fragment, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { InstanceMap, TemplateMap } from '@/core/inventory-grid.ts';
import {
  createDefaultEquipLayout,
  createEquipSlot,
  getCoinCounts,
  getCoinTemplateIds,
  getEligibleSlots,
  getSlotCandidates,
  type EquipLayoutItem,
  type EquipSlot,
} from '@/core/inventory.ts';
import type { CoinDenom } from '@/core/item-types.ts';
import { addCoins, equipOneInstance, removeCoins, setEquipLayout, unequipOneSlot } from '@/state/inventory-edits';
import { usePalette } from '@/theme/palette';

import type { CountPromptRequest } from './prompt-modals';
import { CheckRow, ModalCard, SheetNote, SheetSection, SmallButton, TextBox } from './sheet-controls';

const PURSE_ORDER: readonly CoinDenom[] = ['pp', 'gp', 'ep', 'sp', 'cp'];

type EquipmentPanelProps = {
  layout: EquipLayoutItem[];
  instances: InstanceMap;
  templates: TemplateMap;
  equipped: Record<string, string | null>;
  isReadOnly: boolean;
  onAskCount: (request: CountPromptRequest) => void;
  onOpenInstance: (instanceId: string) => void;
};

// The Equipment section: slots by section, the coin purse, and Configure Slots.
export function EquipmentPanel(props: EquipmentPanelProps) {
  const { layout, isReadOnly } = props;
  const [pickingSlot, setPickingSlot] = useState<EquipSlot | null>(null);
  const [isEditingLayout, setEditingLayout] = useState(false);
  return (
    <SheetSection
      title="Equipment"
      action={isReadOnly ? null : <SmallButton label="Configure" onPress={() => setEditingLayout(true)} />}
    >
      {getLayoutGroups(layout).map((group, i) => (
        <View key={i} style={styles.group}>
          {group.header ? <GroupHeading text={group.header} /> : null}
          {group.rows.map((row, j) => (
            <View key={j} style={styles.slotRow}>
              {row.map(slot => (
                <SlotCard key={slot.id} {...props} slot={slot} onPress={() => setPickingSlot(slot)} />
              ))}
            </View>
          ))}
        </View>
      ))}
      <CoinPurse {...props} />
      <SlotPicker {...props} slot={pickingSlot} onClose={() => setPickingSlot(null)} />
      {isEditingLayout ? <LayoutEditor layout={layout} onClose={() => setEditingLayout(false)} /> : null}
    </SheetSection>
  );
}

type LayoutGroup = { header: string | null; rows: EquipSlot[][] };

// The visible slots in their sections; consecutive side-by-side slots share a row.
function getLayoutGroups(layout: EquipLayoutItem[]): LayoutGroup[] {
  const groups: LayoutGroup[] = [];
  let current: LayoutGroup | null = null;
  let isLastInRow = false;
  layout.forEach(item => {
    if (item.type === 'header') {
      current = { header: item.label, rows: [] };
      groups.push(current);
      isLastInRow = false;
      return;
    }
    if (!item.visible) return;
    if (!current) {
      current = { header: null, rows: [] };
      groups.push(current);
    }
    if (item.inRow && isLastInRow) current.rows[current.rows.length - 1].push(item);
    else current.rows.push([item]);
    isLastInRow = item.inRow;
  });
  return groups;
}

function GroupHeading({ text }: { text: string }) {
  const palette = usePalette();
  return (
    <Text style={[styles.groupHeading, { color: palette.textDim }]} accessibilityRole="header">
      {text}
    </Text>
  );
}

type SlotCardProps = EquipmentPanelProps & { slot: EquipSlot; onPress: () => void };

// One slot: its label and what is in it; a tap opens its picker.
function SlotCard({ slot, instances, templates, equipped, isReadOnly, onPress }: SlotCardProps) {
  const palette = usePalette();
  const instanceId = equipped[slot.id];
  const instance = instanceId ? instances[instanceId] : null;
  const template = instance ? templates[instance.templateId] : undefined;
  const label = slot.panelLabel || slot.label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${slot.label}: ${template?.name ?? 'empty'}`}
      accessibilityState={{ disabled: isReadOnly }}
      disabled={isReadOnly}
      onPress={onPress}
      style={({ pressed }) => [
        styles.slot,
        {
          backgroundColor: template ? palette.surface : palette.panel,
          borderColor: template ? palette.border2 : palette.border,
        },
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.slotLabel, { color: palette.textDim }]} numberOfLines={1}>
        {label}
        {slot.attuneOnly ? ' ✦' : ''}
      </Text>
      <Text style={[styles.slotItem, { color: template ? palette.text : palette.textDim }]} numberOfLines={2}>
        {template?.name ?? '—'}
      </Text>
    </Pressable>
  );
}

type SlotPickerProps = EquipmentPanelProps & { slot: EquipSlot | null; onClose: () => void };

// What a slot may hold: Unequip, then every owned item that fits it.
function SlotPicker({ slot, instances, templates, equipped, onClose, onOpenInstance }: SlotPickerProps) {
  const palette = usePalette();
  if (!slot) return null;
  const currentId = equipped[slot.id];
  const candidates = getSlotCandidates(instances, templates, slot);
  return (
    <ModalCard isVisible title={slot.label} onClose={onClose}>
      {currentId && instances[currentId] ? (
        <View style={styles.pickerRow}>
          <SmallButton
            label="Unequip"
            onPress={() => {
              unequipOneSlot(slot.id);
              onClose();
            }}
          />
          <SmallButton
            label="Details"
            onPress={() => {
              onClose();
              onOpenInstance(currentId);
            }}
          />
        </View>
      ) : null}
      {candidates.length ? (
        candidates.map(inst => {
          const template = templates[inst.templateId];
          const isHere = currentId === inst.id;
          return (
            <Pressable
              key={inst.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isHere }}
              onPress={() => {
                equipOneInstance(inst.id, slot.id);
                onClose();
              }}
              style={({ pressed }) => [
                styles.pick,
                { borderColor: isHere ? palette.accent : palette.border, backgroundColor: palette.surface },
                pressed && styles.pressed,
              ]}
            >
              <Text style={{ color: palette.text }}>
                {template.name}
                {inst.stackCount > 1 ? ` ×${inst.stackCount}` : ''}
                {isHere ? ' (equipped)' : ''}
              </Text>
            </Pressable>
          );
        })
      ) : (
        <SheetNote
          text={slot.attuneOnly ? 'No items requiring attunement in your inventory.' : 'No items in your inventory.'}
        />
      )}
    </ModalCard>
  );
}

type EquipPickerProps = {
  instanceId: string | null;
  layout: EquipLayoutItem[];
  instances: InstanceMap;
  templates: TemplateMap;
  equipped: Record<string, string | null>;
  onClose: () => void;
};

// Which slot an item goes in, each slot naming what it holds now.
export function EquipPicker({ instanceId, layout, instances, templates, equipped, onClose }: EquipPickerProps) {
  const palette = usePalette();
  const instance = instanceId ? instances[instanceId] : null;
  if (!instance) return null;
  const template = templates[instance.templateId];
  const slots = getEligibleSlots(layout, template);
  return (
    <ModalCard isVisible title="Equip to Slot" onClose={onClose}>
      {slots.length ? (
        slots.map(slot => {
          const occupantId = equipped[slot.id];
          const occupant = occupantId ? instances[occupantId] : null;
          const occupantName = occupant ? templates[occupant.templateId]?.name : null;
          return (
            <Pressable
              key={slot.id}
              accessibilityRole="button"
              onPress={() => {
                equipOneInstance(instance.id, slot.id);
                onClose();
              }}
              style={({ pressed }) => [
                styles.pick,
                { borderColor: palette.border, backgroundColor: palette.surface },
                pressed && styles.pressed,
              ]}
            >
              <Text style={{ color: palette.text }}>
                {slot.label}
                {occupantName ? ` (${occupantName})` : ''}
              </Text>
            </Pressable>
          );
        })
      ) : (
        <SheetNote text="No slot takes this item." />
      )}
    </ModalCard>
  );
}

// ─── THE COIN PURSE ───

// Every coin carried, wherever it is, with + and − to add or spend some.
function CoinPurse({ instances, templates, isReadOnly, onAskCount }: EquipmentPanelProps) {
  const palette = usePalette();
  const counts = getCoinCounts(instances, templates);
  const coinIds = getCoinTemplateIds(templates);
  const ask = (denom: CoinDenom, isAdding: boolean) => {
    const templateId = coinIds[denom];
    const name = templateId ? templates[templateId].name : denom;
    if (!templateId) return;
    onAskCount({
      title: isAdding ? `Add ${name}s` : `Remove ${name}s`,
      text: isAdding ? 'How many?' : `How many? (you have ${counts[denom].toLocaleString()})`,
      confirmLabel: isAdding ? 'Add' : 'Remove',
      initial: 1,
      max: isAdding ? undefined : counts[denom],
      onConfirm: count => (isAdding ? addCoins(templateId, count) : removeCoins(templateId, count)),
    });
  };
  return (
    <View style={styles.group}>
      <GroupHeading text="Coin Purse" />
      <View style={styles.purse}>
        {PURSE_ORDER.map(denom => (
          <View key={denom} style={[styles.coin, { borderColor: palette.border, opacity: counts[denom] ? 1 : 0.7 }]}>
            <Text style={[styles.coinLabel, { color: palette.coins[denom] }]}>{denom.toUpperCase()}</Text>
            <Text style={[styles.coinCount, { color: palette.text }]}>{counts[denom].toLocaleString()}</Text>
            {!isReadOnly && coinIds[denom] ? (
              <View style={styles.coinActions}>
                <SmallButton
                  label="−"
                  accessibilityLabel={`Remove ${denom.toUpperCase()}`}
                  isDisabled={!counts[denom]}
                  onPress={() => ask(denom, false)}
                />
                <SmallButton
                  label="+"
                  accessibilityLabel={`Add ${denom.toUpperCase()}`}
                  onPress={() => ask(denom, true)}
                />
              </View>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

// ─── THE LAYOUT EDITOR ───

// Edits a draft of the slot layout; Apply saves it with the character.
function LayoutEditor({ layout, onClose }: { layout: EquipLayoutItem[]; onClose: () => void }) {
  const [draft, setDraft] = useState<EquipLayoutItem[]>(() => layout.map(item => ({ ...item })));
  const update = (index: number, change: Partial<EquipSlot>) =>
    setDraft(draft.map((item, i) => (i === index ? ({ ...item, ...change } as EquipLayoutItem) : item)));
  const move = (index: number, by: number) => {
    const to = index + by;
    if (to < 0 || to >= draft.length) return;
    const next = [...draft];
    const [moved] = next.splice(index, 1);
    next.splice(to, 0, moved);
    setDraft(next);
  };
  const apply = () => {
    setEquipLayout(draft);
    onClose();
  };
  return (
    <ModalCard
      isVisible
      title="Configure Slots"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Reset" onPress={() => setDraft(createDefaultEquipLayout())} />
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label="Apply" isPrimary onPress={apply} />
        </>
      }
    >
      {draft.map((item, i) => (
        <LayoutRow
          key={i}
          item={item}
          isFirst={i === 0}
          isLast={i === draft.length - 1}
          onChange={change => update(i, change)}
          onMove={by => move(i, by)}
          onRemove={() => setDraft(draft.filter((_, j) => j !== i))}
        />
      ))}
      <View style={styles.pickerRow}>
        <SmallButton label="+ Section" onPress={() => setDraft([...draft, { type: 'header', label: 'New Section' }])} />
        <SmallButton label="+ Slot" onPress={() => setDraft([...draft, createEquipSlot(draft)])} />
      </View>
    </ModalCard>
  );
}

type LayoutRowProps = {
  item: EquipLayoutItem;
  isFirst: boolean;
  isLast: boolean;
  onChange: (change: Partial<EquipSlot>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
};

// One section heading or slot in the editor: its label, its switches, and moves.
function LayoutRow({ item, isFirst, isLast, onChange, onMove, onRemove }: LayoutRowProps) {
  const palette = usePalette();
  const isHeader = item.type === 'header';
  return (
    <View
      style={[
        styles.layoutRow,
        { borderColor: palette.border, backgroundColor: isHeader ? palette.surface : palette.panel },
      ]}
    >
      <TextBox label={isHeader ? 'Section' : 'Slot'} value={item.label} onChangeText={label => onChange({ label })} />
      {item.type === 'slot' ? (
        <Fragment>
          <CheckRow label="Shown" isChecked={item.visible} onToggle={() => onChange({ visible: !item.visible })} />
          <CheckRow label="Side by side" isChecked={item.inRow} onToggle={() => onChange({ inRow: !item.inRow })} />
          <CheckRow
            label="Attunement only"
            isChecked={item.attuneOnly}
            onToggle={() => onChange({ attuneOnly: !item.attuneOnly })}
          />
        </Fragment>
      ) : null}
      <View style={styles.pickerRow}>
        <SmallButton
          label="↑"
          accessibilityLabel={`Move ${item.label} up`}
          isDisabled={isFirst}
          onPress={() => onMove(-1)}
        />
        <SmallButton
          label="↓"
          accessibilityLabel={`Move ${item.label} down`}
          isDisabled={isLast}
          onPress={() => onMove(1)}
        />
        <SmallButton label="Remove" onPress={onRemove} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 6 },
  groupHeading: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  slotRow: { flexDirection: 'row', gap: 6 },
  slot: { flex: 1, borderWidth: 1, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6, gap: 1, minHeight: 48 },
  slotLabel: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  slotItem: { fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.7 },
  pickerRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pick: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 10 },
  purse: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  coin: { borderWidth: 1, borderRadius: 6, padding: 6, alignItems: 'center', gap: 2, minWidth: 64, flexGrow: 1 },
  coinLabel: { fontSize: 13, fontWeight: '800' },
  coinCount: { fontSize: 16, fontWeight: '700' },
  coinActions: { flexDirection: 'row', gap: 4 },
  layoutRow: { borderWidth: 1, borderRadius: 6, padding: 8, gap: 4 },
});
