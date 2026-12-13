// ─── item-details-modal.tsx ───
// An item's card: what it is (rarity, weight, cost, stack, damage, attunement,
// tags, description) and what can be done with it. A Browse item is placed,
// added or filed; an owned one is moved, turned, equipped, stashed or removed.
// Ported from the root render-sidebar.js details card and the item context menu.
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { getItemGrantLabel } from '@/core/effects.ts';
import type { GameData } from '@/core/game-data.ts';
import { isPlaced, type TemplateMap } from '@/core/inventory-grid.ts';
import { getEquippedSlotId } from '@/core/inventory.ts';
import { getAttunementText, getItemAbilities, getItemDetailRows, getItemRarityText } from '@/core/item-details.ts';
import type { ItemInstance, ItemTemplate } from '@/core/item-types.ts';
import { getItemStackSize, isStackable } from '@/core/stacking.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { useAppStore } from '@/state/app-store';
import {
  addTemplateToOpenGrid,
  addTemplateToStash,
  deleteCustomItem,
  holdInstance,
  holdTemplate,
  isCustomTemplate,
  removeOneInstance,
  rotateInstance,
  stashOneInstance,
  unequipOneSlot,
} from '@/state/inventory-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';

import { getItemColor } from './item-visuals';
import { MarkdownView } from './markdown-view';
import type { CountPromptRequest } from './prompt-modals';
import { ModalCard, SmallButton } from './sheet-controls';

// Which item the card shows: one from the Browse list, or one the character owns.
export type ItemDetailsTarget = { kind: 'template'; templateId: string } | { kind: 'instance'; instanceId: string };

type ItemDetailsModalProps = {
  target: ItemDetailsTarget | null;
  templates: TemplateMap;
  character: CharacterMeta;
  data: GameData;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
  onClose: () => void;
  // Asks how many, for a stack.
  onAskCount: (request: CountPromptRequest) => void;
  onEquip: (instanceId: string) => void;
  onFile: (template: ItemTemplate) => void;
  // An item was picked up to place; the caller closes the item list so the grid shows.
  onHeld: () => void;
};

// The card, over the screen; null `target` keeps it closed.
export function ItemDetailsModal(props: ItemDetailsModalProps) {
  const { target, templates, character, data, lookUpRefName, onClose } = props;
  const palette = usePalette();
  const instances = useAppStore(state => state.instances);
  const instance = target?.kind === 'instance' ? instances[target.instanceId] : null;
  const template = target
    ? templates[target.kind === 'template' ? target.templateId : (instance?.templateId ?? '')]
    : undefined;
  if (!target || !template || (target.kind === 'instance' && !instance)) return null;

  const rows = getItemDetailRows(template, instance, getItemGrantLabel(instance, character, data));
  const attunement = getAttunementText(template);
  const abilities = getItemAbilities(template);
  return (
    <ModalCard
      isVisible
      title={template.name}
      onClose={onClose}
      footer={
        props.isReadOnly ? (
          <SmallButton label="Close" onPress={onClose} />
        ) : instance ? (
          <InstanceActions {...props} instance={instance} template={template} />
        ) : (
          <TemplateActions {...props} template={template} />
        )
      }
    >
      <Text style={[styles.rarity, { color: getItemColor(palette, template) }]}>{getItemRarityText(template)}</Text>
      <View style={styles.facts}>
        {rows.map(row => (
          <View key={row.label} style={styles.fact}>
            <Text style={[styles.factLabel, { color: palette.textDim }]}>{row.label}</Text>
            <Text style={[styles.factValue, { color: palette.text }]}>{row.value}</Text>
          </View>
        ))}
      </View>
      {attunement ? <Text style={[styles.attunement, { color: palette.accent }]}>{attunement}</Text> : null}
      {template.tags?.length ? (
        <View style={styles.tags}>
          {template.tags.map(tag => (
            <Text key={tag} style={[styles.tag, { color: palette.textDim, borderColor: palette.border }]}>
              {tag}
            </Text>
          ))}
        </View>
      ) : null}
      {template.description ? <MarkdownView source={template.description} lookUpRefName={lookUpRefName} /> : null}
      {abilities.map(ability => (
        <Text key={ability.label} style={{ color: palette.text }}>
          <Text style={styles.abilityLabel}>{ability.label}: </Text>
          {ability.value}
        </Text>
      ))}
    </ModalCard>
  );
}

type TemplateActionsProps = ItemDetailsModalProps & { template: ItemTemplate };

// A Browse item: place it (or add it, in the list layout), stash it, copy or edit it, file it.
function TemplateActions({ template, onClose, onAskCount, onFile, onHeld }: TemplateActionsProps) {
  const isListLayout = useAppStore(state => state.inventoryPrefs.isListLayout);
  const db = useAppStore(state => state.db);
  const isCustom = isCustomTemplate(db, template.id);
  const add = () => {
    onClose();
    if (!isStackable(template)) {
      addTemplateToOpenGrid(template.id);
      return;
    }
    const size = getItemStackSize(template);
    onAskCount({
      title: `Add ${template.name}`,
      text: `How many? (a stack holds ${size})`,
      confirmLabel: 'Add',
      initial: size,
      max: size,
      onConfirm: count => addTemplateToOpenGrid(template.id, count),
    });
  };
  const remove = async () => {
    const copies = Object.values(useAppStore.getState().instances).filter(i => i.templateId === template.id).length;
    const message =
      `Delete “${template.name}” from your items?` + (copies ? ` The ${copies} you carry will be removed too.` : '');
    if (!(await confirmAction(message, 'Delete'))) return;
    onClose();
    deleteCustomItem(template.id);
  };
  if (template.abstract) return <SmallButton label="Close" onPress={onClose} />;
  return (
    <>
      {isListLayout ? (
        <SmallButton label="Add" isPrimary onPress={add} />
      ) : (
        <SmallButton
          label="Place"
          isPrimary
          hint="Then tap a spot on the grid"
          onPress={() => {
            onClose();
            if (holdTemplate(template.id)) onHeld();
          }}
        />
      )}
      <SmallButton
        label="Stash"
        hint="Adds it to Needs Placement"
        onPress={() => {
          onClose();
          addTemplateToStash(template.id);
        }}
      />
      <SmallButton label="File…" onPress={() => onFile(template)} />
      {isCustom ? (
        <>
          <SmallButton label="Edit" onPress={() => openItemEditor(onClose, { id: template.id })} />
          <SmallButton label="Delete" onPress={() => void remove()} />
        </>
      ) : (
        <SmallButton
          label="Copy"
          hint="Opens a new item made from this one"
          onPress={() => openItemEditor(onClose, { copy: template.id })}
        />
      )}
    </>
  );
}

// Closes the card and opens the item editor.
function openItemEditor(onClose: () => void, params: { id: string } | { copy: string }): void {
  onClose();
  router.push({ pathname: '/item-editor', params });
}

type InstanceActionsProps = ItemDetailsModalProps & { instance: ItemInstance; template: ItemTemplate };

// An owned item: move or turn it, equip it, place another, stash or remove it.
function InstanceActions({ instance, template, onClose, onEquip, onHeld }: InstanceActionsProps) {
  const palette = usePalette();
  const isListLayout = useAppStore(state => state.inventoryPrefs.isListLayout);
  const equipped = useAppStore(state => state.equipped);
  const db = useAppStore(state => state.db);
  const [note, setNote] = useState('');
  const slotId = getEquippedSlotId(equipped, instance.id);
  const isOnGrid = isPlaced(instance);
  const remove = async () => {
    const contents = Object.values(useAppStore.getState().instances).filter(i => i.containerId === instance.id).length;
    if (contents && !(await confirmAction(`Remove ${template.name} and the ${contents} things inside it?`, 'Remove'))) {
      return;
    }
    onClose();
    removeOneInstance(instance.id);
  };
  return (
    <>
      {note ? <Text style={[styles.note, { color: palette.danger }]}>{note}</Text> : null}
      {isListLayout ? null : (
        <SmallButton
          label={isOnGrid ? 'Move' : 'Place'}
          isPrimary
          hint="Then tap a spot on the grid"
          onPress={() => {
            onClose();
            if (holdInstance(instance.id)) onHeld();
          }}
        />
      )}
      <SmallButton
        label="Rotate"
        onPress={() => setNote(rotateInstance(instance.id) ? '' : 'No room to turn it where it lies.')}
      />
      {slotId ? (
        <SmallButton label="Unequip" onPress={() => unequipOneSlot(slotId)} />
      ) : (
        <SmallButton label="Equip…" onPress={() => onEquip(instance.id)} />
      )}
      {isListLayout ? null : (
        <SmallButton
          label="Another"
          hint="Places another copy"
          onPress={() => {
            onClose();
            if (holdTemplate(template.id)) onHeld();
          }}
        />
      )}
      {isOnGrid ? (
        <SmallButton
          label="Stash"
          hint="Moves it to Needs Placement"
          onPress={() => {
            onClose();
            stashOneInstance(instance.id);
          }}
        />
      ) : null}
      {isCustomTemplate(db, template.id) ? (
        <SmallButton label="Edit" onPress={() => openItemEditor(onClose, { id: template.id })} />
      ) : null}
      <SmallButton label="Remove" onPress={() => void remove()} />
    </>
  );
}

const styles = StyleSheet.create({
  rarity: { fontSize: 14, fontWeight: '700' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  fact: { gap: 1, minWidth: 90 },
  factLabel: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  factValue: { fontSize: 15, fontWeight: '600' },
  attunement: { fontSize: 14, fontStyle: 'italic' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { fontSize: 12, borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  abilityLabel: { fontWeight: '700' },
  note: { width: '100%', fontSize: 13 },
});
