// ─── status-section.tsx ───
// The conditions the character is under, as chips: the ones worked out from the
// inventory (Encumbered) first, then the ones picked. A stacking status shows its
// level, and its × takes one level off. Ported from the root statuses.js.
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import type { GameData, StatusDef } from '@/core/game-data.ts';
import { getPickableStatuses } from '@/core/game-data.ts';
import type { EncumbranceLevel } from '@/core/inventory-grid.ts';
import {
  getDerivedStatusIds,
  getPickedStatusIds,
  getStatusById,
  getStatusLevel,
  isLeveledStatus,
  removeStatusLevel,
  togglePickerStatus,
} from '@/core/statuses.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { updateLiveCharacter } from '@/state/character-edits';
import { usePalette } from '@/theme/palette';

import { MarkdownView } from './markdown-view';
import { ModalCard, SheetNote, SheetSection, SmallButton } from './sheet-controls';

type StatusSectionProps = {
  character: CharacterMeta;
  data: GameData;
  encumbranceLevel: EncumbranceLevel;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
};

// The Statuses section with its + Add picker.
export function StatusSection({ character, data, encumbranceLevel, isReadOnly, lookUpRefName }: StatusSectionProps) {
  const [isPickerOpen, setPickerOpen] = useState(false);
  const [shownStatus, setShownStatus] = useState<{ status: StatusDef; isDerived: boolean } | null>(null);
  const derived = getDerivedStatusIds(data, encumbranceLevel)
    .map(id => getStatusById(data, id))
    .filter((s): s is StatusDef => !!s);
  const picked = getPickedStatusIds(data, character)
    .map(id => getStatusById(data, id))
    .filter((s): s is StatusDef => !!s);

  const editStatuses = (next: string[] | null) => updateLiveCharacter(c => (next ? { ...c, statuses: next } : null));

  return (
    <SheetSection
      title="Statuses"
      action={isReadOnly ? null : <SmallButton label="+ Add" onPress={() => setPickerOpen(true)} />}
    >
      {!derived.length && !picked.length ? <SheetNote text="No statuses." /> : null}
      <View style={styles.chips}>
        {derived.map(status => (
          <StatusChip
            key={status.id}
            status={status}
            level={0}
            isDerived
            onShow={() => setShownStatus({ status, isDerived: true })}
          />
        ))}
        {picked.map(status => (
          <StatusChip
            key={status.id}
            status={status}
            level={getStatusLevel(data, character, status.id)}
            isDerived={false}
            onShow={() => setShownStatus({ status, isDerived: false })}
            onRemove={isReadOnly ? undefined : () => editStatuses(removeStatusLevel(data, character, status.id))}
          />
        ))}
      </View>

      <ModalCard
        isVisible={isPickerOpen}
        title="Add a status"
        onClose={() => setPickerOpen(false)}
        footer={<SmallButton label="Done" isPrimary onPress={() => setPickerOpen(false)} />}
      >
        <StatusPickerList
          character={character}
          data={data}
          lookUpRefName={lookUpRefName}
          onTap={id => editStatuses(togglePickerStatus(data, character, id))}
        />
      </ModalCard>

      <ModalCard
        isVisible={shownStatus !== null}
        title={shownStatus?.status.name ?? ''}
        onClose={() => setShownStatus(null)}
        footer={<SmallButton label="Close" onPress={() => setShownStatus(null)} />}
      >
        {shownStatus ? (
          <>
            <SheetNote
              text={
                shownStatus.isDerived
                  ? 'From inventory'
                  : isLeveledStatus(shownStatus.status)
                    ? `Level ${getStatusLevel(data, character, shownStatus.status.id)} of ${shownStatus.status.maxLevel}`
                    : 'Status'
              }
            />
            <MarkdownView source={shownStatus.status.description} lookUpRefName={lookUpRefName} />
          </>
        ) : null}
      </ModalCard>
    </SheetSection>
  );
}

type StatusChipProps = {
  status: StatusDef;
  level: number;
  isDerived: boolean;
  onShow: () => void;
  onRemove?: () => void;
};

function StatusChip({ status, level, isDerived, onShow, onRemove }: StatusChipProps) {
  const palette = usePalette();
  const isLeveled = isLeveledStatus(status);
  return (
    <View
      style={[
        styles.chip,
        {
          backgroundColor: isDerived ? palette.field : palette.surface,
          borderColor: isDerived ? palette.danger : palette.border2,
        },
      ]}
    >
      <Pressable accessibilityRole="button" accessibilityHint="Shows what this status does" onPress={onShow}>
        <Text style={[styles.chipName, { color: palette.text }]}>
          {status.name}
          {isLeveled && level ? <Text style={{ color: palette.accent }}>{` ${level}`}</Text> : null}
        </Text>
      </Pressable>
      {onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isLeveled && level > 1 ? `Remove a level of ${status.name}` : `Remove ${status.name}`}
          hitSlop={8}
          onPress={onRemove}
        >
          <Text style={[styles.remove, { color: palette.textDim }]}>×</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type StatusPickerListProps = {
  character: CharacterMeta;
  data: GameData;
  lookUpRefName: RefNameLookup;
  onTap: (id: string) => void;
};

// Every status a player can pick, the active ones ticked. Tapping a stacking one
// adds a level, up to its maximum; the chip's × takes levels back off.
function StatusPickerList({ character, data, lookUpRefName, onTap }: StatusPickerListProps) {
  const palette = usePalette();
  const pickable = getPickableStatuses(data);
  if (!pickable.length) return <SheetNote text="No statuses loaded (data/statuses.json)." />;
  const picked = getPickedStatusIds(data, character);
  return (
    <>
      {pickable.map(status => {
        const isPicked = picked.includes(status.id);
        const isLeveled = isLeveledStatus(status);
        const level = getStatusLevel(data, character, status.id);
        const isMaxed = isLeveled && level >= status.maxLevel;
        const levelText = isLeveled
          ? isPicked
            ? `Level ${level} / ${status.maxLevel}`
            : `Up to level ${status.maxLevel}`
          : '';
        return (
          <Pressable
            key={status.id}
            accessibilityRole={isLeveled ? 'button' : 'checkbox'}
            accessibilityState={isLeveled ? { disabled: isMaxed } : { checked: isPicked }}
            accessibilityHint={
              isLeveled ? (isMaxed ? `At its maximum, level ${status.maxLevel}` : 'Adds a level') : undefined
            }
            onPress={() => onTap(status.id)}
            style={({ pressed }) => [
              styles.option,
              {
                borderColor: isPicked ? palette.accent : palette.border,
                backgroundColor: isPicked ? palette.surface : palette.panel,
              },
              (pressed || isMaxed) && styles.dimmed,
            ]}
          >
            <View style={styles.optionHead}>
              <Text style={[styles.tick, { color: palette.accent }]}>{isPicked ? '✓' : ''}</Text>
              <Text style={[styles.optionName, { color: palette.text }]}>{status.name}</Text>
              {levelText ? <Text style={[styles.optionLevel, { color: palette.textDim }]}>{levelText}</Text> : null}
            </View>
            <MarkdownView source={status.description} lookUpRefName={lookUpRefName} />
          </Pressable>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipName: { fontSize: 14, fontWeight: '600' },
  remove: { fontSize: 18, fontWeight: '700' },
  option: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 6 },
  optionHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  tick: { width: 16, fontWeight: '700' },
  optionName: { fontSize: 15, fontWeight: '700', flex: 1 },
  optionLevel: { fontSize: 12 },
  dimmed: { opacity: 0.6 },
});
