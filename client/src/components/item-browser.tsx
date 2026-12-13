// ─── item-browser.tsx ───
// The Items list beside the inventory: every item to add, searched and filtered,
// in the chosen order and the device's folders, each variant family folded under
// its card. Ported from the root render-sidebar.js, item-sort.js and folders.js.
// A tap opens an item's card (where it is placed, stashed, edited or filed); a
// tap on a family's card unfolds it.
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { RARITY_LABELS, RARITY_ORDER } from '@/core/constants.ts';
import type { TemplateMap } from '@/core/inventory-grid.ts';
import {
  areAllFoldersCollapsed,
  createFolder,
  deleteFolder,
  getAllItemTags,
  getBrowseRows,
  getDefaultFolderId,
  getExplicitFolderId,
  getFolderItemCount,
  getFolderName,
  ITEM_SORTS,
  renameFolder,
  restoreDefaultFolders,
  setAllFoldersCollapsed,
  setItemFolder,
  toggleFolderCollapsed,
  UNFILED_ID,
  type BrowseFilter,
  type BrowseRow,
} from '@/core/item-browse.ts';
import { getBrowseSubtitle } from '@/core/item-details.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import { useAppStore } from '@/state/app-store';
import { setFolderPrefs, setItemSortPrefs } from '@/state/inventory-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';

import { getItemColor, ShapePreview } from './item-visuals';
import { TextPrompt, type TextPromptRequest } from './prompt-modals';
import { ChoiceChip, ModalCard, SheetNote, SmallButton, TextBox } from './sheet-controls';

const ROW_INDENT = 14; // px per level of a family

type ItemBrowserProps = {
  templates: TemplateMap;
  isReadOnly: boolean;
  heldTemplateId: string | null;
  onOpenTemplate: (templateId: string) => void;
};

// The Items list: search, filters and folders above, the rows below.
export function ItemBrowser({ templates, isReadOnly, heldTemplateId, onOpenTemplate }: ItemBrowserProps) {
  const palette = usePalette();
  const prefs = useAppStore(state => state.inventoryPrefs);
  const [filter, setFilter] = useState<BrowseFilter>({ search: '', rarity: '', tag: '' });
  const [openFamilyIds, setOpenFamilyIds] = useState<ReadonlySet<string>>(new Set());
  const [isFiltersOpen, setFiltersOpen] = useState(false);
  const [prompt, setPrompt] = useState<TextPromptRequest | null>(null);
  const rows = getBrowseRows(templates, filter, prefs.sort, prefs.folders, openFamilyIds);
  const isNarrowed = !!(filter.rarity || filter.tag);
  const isSearching = !!filter.search.trim();
  const hasFolders = prefs.folders.folders.length > 0;

  const toggleFamily = (id: string) => {
    const next = new Set(openFamilyIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setOpenFamilyIds(next);
  };
  const newFolder = () =>
    setPrompt({
      title: 'New Folder',
      label: 'Name',
      confirmLabel: 'Create',
      initial: '',
      onConfirm: name => setFolderPrefs(createFolder(prefs.folders, name).prefs),
    });
  const restoreFolders = async () => {
    const filed = Object.keys(prefs.folders.assign).length;
    const moving = filed
      ? `${filed} item${filed > 1 ? 's' : ''} you filed by hand will move back to the folder its type belongs in.\n\n`
      : '';
    const message =
      'Restore every item to its default folder?\n\n' +
      moving +
      'Any missing default folder is re-created. Folders you made yourself are kept, but items will leave them.';
    if (await confirmAction(message, 'Restore')) setFolderPrefs(restoreDefaultFolders(prefs.folders));
  };

  return (
    <View style={styles.column}>
      <View style={[styles.head, { borderBottomColor: palette.border }]}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
            Items
          </Text>
          {isReadOnly ? null : (
            <SmallButton label="New Item" hint="Opens the item editor" onPress={() => router.push('/item-editor')} />
          )}
        </View>
        <View style={styles.searchRow}>
          <View style={styles.search}>
            <TextBox
              label="Search"
              value={filter.search}
              onChangeText={search => setFilter({ ...filter, search })}
              placeholder="Name or description"
              autoCorrect={false}
            />
          </View>
          <SmallButton
            label={isNarrowed ? 'Filters •' : 'Filters'}
            hint="Rarity, tag and sort order"
            onPress={() => setFiltersOpen(true)}
          />
        </View>
        <View style={styles.toolRow}>
          {hasFolders ? (
            <SmallButton
              label={areAllFoldersCollapsed(prefs.folders) ? 'Open all' : 'Close all'}
              isDisabled={isSearching}
              hint={isSearching ? 'A search keeps every folder open' : undefined}
              onPress={() =>
                setFolderPrefs(setAllFoldersCollapsed(prefs.folders, !areAllFoldersCollapsed(prefs.folders)))
              }
            />
          ) : null}
          <SmallButton label="New folder" onPress={newFolder} />
          <SmallButton label="Restore folders" onPress={() => void restoreFolders()} />
        </View>
        {!rows.length ? <SheetNote text="No item matches." /> : null}
      </View>
      <FlatList
        data={rows}
        keyExtractor={row => row.key}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={30}
        renderItem={({ item: row }) =>
          row.kind === 'folder' ? (
            <FolderHeader row={row} templates={templates} onEdit={setPrompt} />
          ) : (
            <BrowseCard
              row={row}
              isHeld={row.template.id === heldTemplateId}
              onPress={() => (row.hasVariants ? toggleFamily(row.template.id) : onOpenTemplate(row.template.id))}
            />
          )
        }
      />
      <BrowseFilters
        isVisible={isFiltersOpen}
        filter={filter}
        templates={templates}
        onChange={setFilter}
        onClose={() => setFiltersOpen(false)}
      />
      <TextPrompt request={prompt} onClose={() => setPrompt(null)} />
    </View>
  );
}

type FolderHeaderProps = {
  row: Extract<BrowseRow, { kind: 'folder' }>;
  templates: TemplateMap;
  onEdit: (request: TextPromptRequest) => void;
};

// A folder's header: a tap folds it; its own folders can be renamed or deleted (Unfiled is virtual).
function FolderHeader({ row, templates, onEdit }: FolderHeaderProps) {
  const palette = usePalette();
  const prefs = useAppStore(state => state.inventoryPrefs.folders);
  const isUnfiled = row.id === UNFILED_ID;
  const rename = () =>
    onEdit({
      title: 'Rename Folder',
      label: 'Name',
      confirmLabel: 'Rename',
      initial: row.name,
      onConfirm: name => setFolderPrefs(renameFolder(useAppStore.getState().inventoryPrefs.folders, row.id, name)),
    });
  const remove = async () => {
    const n = getFolderItemCount(prefs, templates, row.id);
    const message = n
      ? `Delete the folder “${row.name}”?\n\nIts items will be re-filed automatically; no items are deleted.`
      : `Delete the folder “${row.name}”?`;
    if (await confirmAction(message, 'Delete')) {
      setFolderPrefs(deleteFolder(useAppStore.getState().inventoryPrefs.folders, row.id));
    }
  };
  return (
    <View style={[styles.folder, { borderBottomColor: palette.border2 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: row.isExpanded, disabled: row.isLocked }}
        accessibilityHint={row.isLocked ? 'A search keeps every folder open' : undefined}
        disabled={row.isLocked}
        onPress={() => setFolderPrefs(toggleFolderCollapsed(useAppStore.getState().inventoryPrefs.folders, row.id))}
        style={styles.folderToggle}
      >
        <Text style={[styles.caret, { color: palette.textDim }]}>{row.isExpanded ? '▾' : '▸'}</Text>
        <Text style={[styles.folderName, { color: palette.text }]} numberOfLines={1}>
          {row.name}
        </Text>
        <Text style={[styles.folderCount, { color: palette.textDim }]}>{row.count}</Text>
      </Pressable>
      {isUnfiled ? null : (
        <>
          <IconButton label="✎" accessibilityLabel={`Rename ${row.name}`} onPress={rename} />
          <IconButton label="✕" accessibilityLabel={`Delete ${row.name}`} onPress={() => void remove()} />
        </>
      )}
    </View>
  );
}

function IconButton({
  label,
  accessibilityLabel,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const palette = usePalette();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} hitSlop={8} onPress={onPress}>
      <Text style={[styles.iconButton, { color: palette.textDim }]}>{label}</Text>
    </Pressable>
  );
}

type BrowseCardProps = { row: Extract<BrowseRow, { kind: 'item' }>; isHeld: boolean; onPress: () => void };

// One item: its colour, name and weight, and its shape. A family's card says how many it holds.
function BrowseCard({ row, isHeld, onPress }: BrowseCardProps) {
  const palette = usePalette();
  const { template } = row;
  const color = getItemColor(palette, template);
  const familyCount = template.variantIds?.length ?? 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${template.name}, ${getBrowseSubtitle(template)}`}
      accessibilityHint={
        row.hasVariants ? `${row.isOpen ? 'Folds' : 'Unfolds'} ${familyCount} variants` : 'Opens its card'
      }
      accessibilityState={row.hasVariants ? { expanded: row.isOpen } : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          marginLeft: row.depth * ROW_INDENT,
          backgroundColor: isHeld ? palette.surface : palette.panel,
          borderColor: isHeld ? palette.accent : palette.border,
        },
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.swatch, { backgroundColor: color }]} />
      <View style={styles.cardText}>
        <Text style={[styles.cardName, { color: palette.text }]} numberOfLines={2}>
          {template.name}
        </Text>
        <Text style={[styles.cardSub, { color: palette.textDim }]} numberOfLines={1}>
          {getBrowseSubtitle(template)}
        </Text>
      </View>
      {row.hasVariants ? (
        <Text style={[styles.family, { color: palette.accent }]}>
          {row.isOpen ? '▾' : '▸'} {familyCount}
        </Text>
      ) : (
        <ShapePreview shape={template.shape} color={color} />
      )}
    </Pressable>
  );
}

type BrowseFiltersProps = {
  isVisible: boolean;
  filter: BrowseFilter;
  templates: TemplateMap;
  onChange: (filter: BrowseFilter) => void;
  onClose: () => void;
};

// Rarity, tag and the sort order, in a dialog.
function BrowseFilters({ isVisible, filter, templates, onChange, onClose }: BrowseFiltersProps) {
  const sort = useAppStore(state => state.inventoryPrefs.sort);
  const tags = isVisible ? getAllItemTags(templates) : [];
  const sortMode = ITEM_SORTS.find(s => s.id === sort.id) ?? ITEM_SORTS[0];
  return (
    <ModalCard
      isVisible={isVisible}
      title="Filters"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Clear" onPress={() => onChange({ ...filter, rarity: '', tag: '' })} />
          <SmallButton label="Done" isPrimary onPress={onClose} />
        </>
      }
    >
      <ChipGroup label="Sort by">
        {ITEM_SORTS.map(s => (
          <ChoiceChip
            key={s.id}
            label={s.label}
            isSelected={s.id === sort.id}
            onPress={() => setItemSortPrefs({ ...sort, id: s.id })}
          />
        ))}
      </ChipGroup>
      <ChipGroup label="Order">
        {sortMode.dir.map((label, i) => (
          <ChoiceChip
            key={label}
            label={label}
            isSelected={sort.reverse === (i === 1)}
            onPress={() => setItemSortPrefs({ ...sort, reverse: i === 1 })}
          />
        ))}
      </ChipGroup>
      <ChipGroup label="Rarity">
        <ChoiceChip label="Any" isSelected={!filter.rarity} onPress={() => onChange({ ...filter, rarity: '' })} />
        {RARITY_ORDER.map(rarity => (
          <ChoiceChip
            key={rarity}
            label={RARITY_LABELS[rarity]}
            isSelected={filter.rarity === rarity}
            onPress={() => onChange({ ...filter, rarity })}
          />
        ))}
      </ChipGroup>
      <ChipGroup label="Tag">
        <ChoiceChip label="Any" isSelected={!filter.tag} onPress={() => onChange({ ...filter, tag: '' })} />
        {tags.map(tag => (
          <ChoiceChip
            key={tag}
            label={tag}
            isSelected={filter.tag === tag}
            onPress={() => onChange({ ...filter, tag })}
          />
        ))}
      </ChipGroup>
    </ModalCard>
  );
}

function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  const palette = usePalette();
  return (
    <View style={styles.chipGroup}>
      <Text style={[styles.groupLabel, { color: palette.textDim }]}>{label}</Text>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

type FolderPickerProps = { template: ItemTemplate | null; onClose: () => void };

// Files one item: Automatic (its type's folder), any folder, Unfiled, or a new folder.
export function FolderPicker({ template, onClose }: FolderPickerProps) {
  const prefs = useAppStore(state => state.inventoryPrefs.folders);
  const [prompt, setPrompt] = useState<TextPromptRequest | null>(null);
  if (!template) return null;
  const current = getExplicitFolderId(prefs, template.id);
  const automatic = getDefaultFolderId(prefs, template);
  const file = (folderId: string | null) => {
    setFolderPrefs(setItemFolder(useAppStore.getState().inventoryPrefs.folders, template.id, folderId));
    onClose();
  };
  const newFolder = () =>
    setPrompt({
      title: 'New Folder',
      label: 'Name',
      confirmLabel: 'Create',
      initial: '',
      onConfirm: name => {
        const made = createFolder(useAppStore.getState().inventoryPrefs.folders, name);
        setFolderPrefs(setItemFolder(made.prefs, template.id, made.id));
        onClose();
      },
    });
  return (
    <>
      <ModalCard isVisible={!prompt} title={`File “${template.name}”`} onClose={onClose}>
        <View style={styles.chips}>
          <ChoiceChip
            label={automatic ? `Automatic (${getFolderName(prefs, automatic)})` : 'Automatic (by type)'}
            isSelected={current === null}
            onPress={() => file(null)}
          />
          {prefs.folders.map(folder => (
            <ChoiceChip
              key={folder.id}
              label={folder.name}
              isSelected={current === folder.id}
              onPress={() => file(folder.id)}
            />
          ))}
          <ChoiceChip label="Unfiled" isSelected={current === UNFILED_ID} onPress={() => file(UNFILED_ID)} />
          <ChoiceChip label="+ New Folder…" isSelected={false} onPress={newFolder} />
        </View>
      </ModalCard>
      <TextPrompt request={prompt} onClose={() => setPrompt(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  column: { flex: 1 },
  head: { padding: 12, gap: 8, borderBottomWidth: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '700' },
  searchRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  search: { flex: 1 },
  toolRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  list: { padding: 10, gap: 6 },
  folder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: 1,
    paddingTop: 10,
    paddingBottom: 4,
  },
  folderToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  caret: { fontSize: 14, width: 14 },
  folderName: { flex: 1, fontSize: 15, fontWeight: '700' },
  folderCount: { fontSize: 13, fontWeight: '600' },
  iconButton: { fontSize: 15, paddingHorizontal: 2 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 6, padding: 8 },
  pressed: { opacity: 0.7 },
  swatch: { width: 5, alignSelf: 'stretch', borderRadius: 2 },
  cardText: { flex: 1, gap: 2 },
  cardName: { fontSize: 15, fontWeight: '600' },
  cardSub: { fontSize: 12 },
  family: { fontSize: 13, fontWeight: '700' },
  chipGroup: { gap: 6 },
  groupLabel: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
});
