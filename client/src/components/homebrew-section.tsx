// ─── homebrew-section.tsx ───
// The home screen's homebrew: everything custom the account has, filed in folders,
// with who each is enabled for, and each row's menu (edit, enable, move, rename,
// delete). Ported from the root homebrew.js and the "Enable for" panel of
// homebrew-share.js. Dragging to refile is the menu's "Move to…" here, which a thumb
// and a screen reader can use too.
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { collectHomebrewFiles } from '@/core/homebrew-access.ts';
import {
  getHomebrewAccessSummary,
  getHomebrewAccessTargets,
  getHomebrewKindLabel,
  getHomebrewMoveTargets,
  getHomebrewTreeRows,
  type HomebrewAccessLabel,
  type HomebrewAccessTarget,
  type HomebrewTreeRow,
} from '@/core/homebrew-tree.ts';
import { DEFAULT_ITEM_CATALOGUE } from '@/data/shared-data';
import { useAppStore } from '@/state/app-store';
import {
  addHomebrewFolder,
  moveHomebrew,
  removeHomebrewEntry,
  removeHomebrewFolder,
  renameHomebrewFolderTo,
  setHomebrewEnabled,
  setHomebrewFolderOpen,
} from '@/state/homebrew-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';

import { FormButton, FormMessage } from './form-controls';
import { TextPrompt, type TextPromptRequest } from './prompt-modals';
import { CheckRow, ModalCard, SheetNote, SmallButton } from './sheet-controls';

const INDENT = 18; // px per folder deep
const MAX_ACCESS_CHIPS = 2; // then a count, so the name stays on the row
// A modal opened while another closes loses its focus on the web, and may not open at
// all on iOS, so what the menu leads to waits this long for the menu to go.
const MENU_CLOSE_MS = Platform.OS === 'web' ? 50 : 350;

type OpenCard = { kind: 'menu' | 'access' | 'move'; row: HomebrewTreeRow };

function getRowName(row: HomebrewTreeRow): string {
  return row.type === 'folder' ? row.folder.name : row.file.name;
}

// The entry a row opens in the editor. A character's own custom item has none: it is
// edited from that character's Browse list.
function getRowEntryId(row: HomebrewTreeRow): string | null {
  return row.type === 'file' ? (row.file.entryId ?? null) : null;
}

function openEntry(id: string): void {
  router.push({ pathname: '/homebrew-editor', params: { id } });
}

// The Homebrew block of the home screen.
export function HomebrewSection() {
  const palette = usePalette();
  const state = useAppStore();
  const [card, setCard] = useState<OpenCard | null>(null);
  const [prompt, setPrompt] = useState<TextPromptRequest | null>(null);
  const files = collectHomebrewFiles(state, DEFAULT_ITEM_CATALOGUE.ids);
  const rows = getHomebrewTreeRows(state.homebrew, files, state.homebrewOpenFolders);
  const close = () => setCard(null);

  const askForFolder = (parentId: string | null) =>
    setPrompt({
      title: 'New Folder',
      label: 'Folder name',
      confirmLabel: 'Create',
      initial: '',
      onConfirm: name => addHomebrewFolder(name, parentId),
    });

  return (
    <View style={styles.block}>
      <View style={styles.head}>
        <Text style={[styles.heading, { color: palette.accent }]} accessibilityRole="header">
          Homebrew
        </Text>
        <View style={styles.actions}>
          <SmallButton label="+ New Folder" onPress={() => askForFolder(null)} />
          <SmallButton label="+ New Homebrew" isPrimary onPress={() => router.push('/homebrew-editor')} />
        </View>
      </View>
      {rows.length ? null : (
        <FormMessage text="Nothing homebrewed yet. Anything custom you make — an item, a spell, a class — shows up here." />
      )}
      <View style={styles.tree}>
        {rows.map(row => (
          <TreeRow
            key={row.key}
            row={row}
            access={getHomebrewAccessSummary(state, row.key)}
            onMenu={() => setCard({ kind: 'menu', row })}
          />
        ))}
      </View>

      {card?.kind === 'menu' ? (
        <RowMenu
          row={card.row}
          onClose={close}
          onOpenCard={kind => setCard({ kind, row: card.row })}
          onNewFolder={() => askForFolder(card.row.key)}
          onRename={() =>
            setPrompt({
              title: 'Rename Folder',
              label: 'Folder name',
              confirmLabel: 'Rename',
              initial: getRowName(card.row),
              onConfirm: name => renameHomebrewFolderTo(card.row.key, name),
            })
          }
        />
      ) : null}
      {card?.kind === 'access' ? <AccessCard row={card.row} onClose={close} /> : null}
      {card?.kind === 'move' ? <MoveCard row={card.row} onClose={close} /> : null}
      <TextPrompt request={prompt} onClose={() => setPrompt(null)} />
    </View>
  );
}

// ─── ROWS ───

type TreeRowProps = { row: HomebrewTreeRow; access: HomebrewAccessLabel[]; onMenu: () => void };

// A folder opens and closes on a tap; an entry opens in the editor, anything else its menu.
function TreeRow({ row, access, onMenu }: TreeRowProps) {
  const palette = usePalette();
  const name = getRowName(row);
  const isFolder = row.type === 'folder';
  const entryId = getRowEntryId(row);
  const detail = isFolder ? `${row.fileCount}` : getHomebrewKindLabel(row.file.kind);
  const press = () => {
    if (isFolder) setHomebrewFolderOpen(row.key, !row.isOpen);
    else if (entryId) openEntry(entryId);
    else onMenu();
  };
  const spokenDetail = isFolder ? `folder, ${row.fileCount} inside` : [detail, row.file.detail].join(' ').trim();
  const spokenAccess = access.length ? `, enabled for ${access.map(label => label.text).join(', ')}` : '';

  return (
    <View
      style={[
        styles.row,
        { marginLeft: row.depth * INDENT, backgroundColor: palette.surface, borderColor: palette.border },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${spokenDetail}${spokenAccess}`}
        accessibilityState={isFolder ? { expanded: row.isOpen } : undefined}
        onPress={press}
        style={({ pressed }) => [styles.rowMain, pressed && styles.pressed]}
      >
        {isFolder ? <Text style={[styles.caret, { color: palette.accent }]}>{row.isOpen ? '▾' : '▸'}</Text> : null}
        <View style={styles.rowText}>
          <Text style={[styles.rowName, { color: palette.text }]} numberOfLines={2}>
            {name}
          </Text>
          {row.type === 'file' && row.file.detail ? (
            <Text style={[styles.rowDetail, { color: palette.textDim }]} numberOfLines={1}>
              {row.file.detail}
            </Text>
          ) : null}
        </View>
        <AccessChips access={access} />
        <Text style={[styles.rowKind, { color: palette.textDim }]}>{detail}</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Options for ${name}`}
        hitSlop={8}
        onPress={onMenu}
        style={styles.menuButton}
      >
        <Text style={[styles.menuDots, { color: palette.textDim }]}>⋯</Text>
      </Pressable>
    </View>
  );
}

// Who a row is enabled for: a campaign filled, a character outlined, and one a folder
// above gives dimmed.
function AccessChips({ access }: { access: HomebrewAccessLabel[] }) {
  const palette = usePalette();
  if (!access.length) return null;
  return (
    <View style={styles.chips}>
      {access.slice(0, MAX_ACCESS_CHIPS).map((label, index) => (
        <Text
          key={index}
          numberOfLines={1}
          style={[
            styles.chip,
            {
              borderColor: palette.accentSoft,
              backgroundColor: label.isCampaign ? palette.accentSoft : palette.surface,
              color: label.isCampaign ? palette.onAccent : palette.text,
            },
            label.isInherited && styles.inherited,
          ]}
        >
          {label.text}
        </Text>
      ))}
      {access.length > MAX_ACCESS_CHIPS ? (
        <Text style={[styles.rowKind, { color: palette.textDim }]}>+{access.length - MAX_ACCESS_CHIPS}</Text>
      ) : null}
    </View>
  );
}

// ─── A ROW'S MENU ───

type RowMenuProps = {
  row: HomebrewTreeRow;
  onClose: () => void;
  onOpenCard: (kind: 'access' | 'move') => void;
  onNewFolder: () => void;
  onRename: () => void;
};

function RowMenu({ row, onClose, onOpenCard, onNewFolder, onRename }: RowMenuProps) {
  const homebrew = useAppStore(state => state.homebrew);
  const name = getRowName(row);
  const entryId = getRowEntryId(row);
  const canMove = getHomebrewMoveTargets(homebrew, row.key).length > 0;

  // Closes the menu, then does what was picked from it.
  const choose = (action: () => void) => {
    onClose();
    setTimeout(action, MENU_CLOSE_MS);
  };
  const deleteRow = async () => {
    if (row.type === 'folder') {
      const count = row.fileCount;
      const note = count
        ? `\n\nIts ${count} homebrew file${count === 1 ? '' : 's'} move up a level — nothing is deleted.`
        : '';
      if (await confirmAction(`Delete the folder “${name}”?${note}`, 'Delete')) removeHomebrewFolder(row.key);
    } else if (entryId && (await confirmAction(`Delete “${name}”?\n\nThis cannot be undone.`, 'Delete'))) {
      removeHomebrewEntry(entryId);
    }
  };

  return (
    <ModalCard isVisible title={name} onClose={onClose} footer={<SmallButton label="Cancel" onPress={onClose} />}>
      {entryId ? <FormButton label="Edit" onPress={() => choose(() => openEntry(entryId))} /> : null}
      <FormButton label="Enable for…" onPress={() => choose(() => onOpenCard('access'))} />
      {canMove ? <FormButton label="Move to…" onPress={() => choose(() => onOpenCard('move'))} /> : null}
      {row.type === 'folder' ? (
        <>
          <FormButton label="New folder inside" onPress={() => choose(onNewFolder)} />
          <FormButton label="Rename" onPress={() => choose(onRename)} />
        </>
      ) : null}
      {row.type === 'folder' || entryId ? (
        <FormButton label="Delete" variant="danger" onPress={() => choose(() => void deleteRow())} />
      ) : (
        <SheetNote text="This item belongs to a character. Edit or delete it from their Browse list." />
      )}
    </ModalCard>
  );
}

// The folders a row can go to, as the tree reads.
function MoveCard({ row, onClose }: { row: HomebrewTreeRow; onClose: () => void }) {
  const homebrew = useAppStore(state => state.homebrew);
  return (
    <ModalCard
      isVisible
      title={`Move “${getRowName(row)}”`}
      onClose={onClose}
      footer={<SmallButton label="Cancel" onPress={onClose} />}
    >
      {getHomebrewMoveTargets(homebrew, row.key).map(target => (
        <View key={target.id ?? 'top'} style={{ marginLeft: target.depth * INDENT }}>
          <FormButton
            label={target.name}
            onPress={() => {
              moveHomebrew(row.key, target.id);
              onClose();
            }}
          />
        </View>
      ))}
    </ModalCard>
  );
}

// ─── ENABLE FOR ───

// Ticks the campaigns and characters a file or folder is enabled for; each tick is
// saved as it is made.
function AccessCard({ row, onClose }: { row: HomebrewTreeRow; onClose: () => void }) {
  const state = useAppStore();
  const targets = getHomebrewAccessTargets(state, row.key, DEFAULT_ITEM_CATALOGUE.ids);
  const note =
    row.type === 'folder'
      ? 'Everything in this folder, and in the folders inside it, follows what you tick here.'
      : 'A campaign shares it with everyone at that table. A character keeps it to that character alone.';
  return (
    <ModalCard
      isVisible
      title={`Enable “${getRowName(row)}”`}
      onClose={onClose}
      footer={<SmallButton label="Done" isPrimary onPress={onClose} />}
    >
      <SheetNote text={note} />
      <AccessList
        title="Campaigns — everyone at the table"
        emptyText="No campaigns yet."
        targets={targets.campaigns}
        onToggle={target => setHomebrewEnabled(row.key, 'campaigns', target.id, !target.isEnabled)}
      />
      <AccessList
        title="Characters — just that character"
        emptyText="No characters yet."
        targets={targets.characters}
        onToggle={target => setHomebrewEnabled(row.key, 'characters', target.id, !target.isEnabled)}
      />
    </ModalCard>
  );
}

type AccessListProps = {
  title: string;
  emptyText: string;
  targets: HomebrewAccessTarget[];
  onToggle: (target: HomebrewAccessTarget) => void;
};

function AccessList({ title, emptyText, targets, onToggle }: AccessListProps) {
  const palette = usePalette();
  return (
    <View style={styles.accessList}>
      <Text style={[styles.accessTitle, { color: palette.accent }]}>{title}</Text>
      {targets.length ? null : <SheetNote text={emptyText} />}
      {targets.map(target => (
        <CheckRow
          key={target.id}
          label={target.name}
          isChecked={target.isEnabled}
          isDisabled={target.isInherited}
          hint={target.detail}
          onToggle={() => onToggle(target)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  heading: { fontSize: 20, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  tree: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 6 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  caret: { fontSize: 14, width: 14 },
  rowText: { flex: 1, gap: 1 },
  rowName: { fontSize: 15, fontWeight: '600' },
  rowDetail: { fontSize: 12 },
  rowKind: { fontSize: 12, fontWeight: '600' },
  chips: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, maxWidth: '45%' },
  chip: {
    fontSize: 11,
    fontWeight: '600',
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 6,
    paddingVertical: 1,
    flexShrink: 1,
    overflow: 'hidden',
  },
  inherited: { opacity: 0.6 },
  menuButton: { paddingHorizontal: 10, paddingVertical: 4 },
  menuDots: { fontSize: 20, fontWeight: '700' },
  accessList: { gap: 2 },
  accessTitle: { fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
