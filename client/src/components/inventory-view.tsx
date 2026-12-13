// ─── inventory-view.tsx ───
// The character's Inventory page: the weight they carry, the grid (or the list)
// of what they carry, what still needs placing, their equipment and coin purse,
// and the Items list behind a tab on the right edge to add from. Ported from the
// root render-stats.js, inventory-list.js, the stash and the container tabs.
//
// On a phone an item is put down by tapping: pick it up from its card (Place or
// Move), then tap a spot. Holding an item on the grid drags it instead.
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import type { CharacterMeta } from '@/core/character.ts';
import { GRID_COLS } from '@/core/constants.ts';
import { formatCost } from '@/core/cost.ts';
import type { GameData } from '@/core/game-data.ts';
import {
  getCarryingCapacity,
  getEncumbranceLevel,
  getNormalRows,
  getRoundedCarriedWeight,
  type EncumbranceLevel,
  type TemplateMap,
} from '@/core/inventory-grid.ts';
import {
  getEquipLayout,
  getInstanceValue,
  getInstanceWeight,
  getInventoryListInstances,
  getMainGridVisibleRows,
  getPlacedContainers,
  getPlacedInGrid,
  getStashedInGrid,
  type GridArea,
} from '@/core/inventory.ts';
import type { ItemTemplate } from '@/core/item-types.ts';
import { formatWeight, getItemStackSize, isStackable } from '@/core/stacking.ts';
import type { RefNameLookup } from '@/core/tag-chips.ts';
import { useAppStore, type HeldItem } from '@/state/app-store';
import { getItemTemplates } from '@/state/game-data';
import {
  canPlaceHeldItem,
  dropDraggedInstance,
  getCarryingStrength,
  getGridArea,
  getHeldItemSpot,
  getOpenGridId,
  openInventoryGrid,
  placeHeldItem,
  releaseHeldItem,
  removeOpenGridStash,
  rotateHeldItem,
  setInventoryListLayout,
  settleInventoryGrid,
  stashOpenGrid,
} from '@/state/inventory-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';

import { EDGE_HANDLE_WIDTH, EdgeDrawer, isEdgeDrawerDocked } from './edge-drawer';
import { EquipmentPanel, EquipPicker } from './equipment-panel';
import { InventoryBoard, type BoardScroller } from './inventory-board';
import { FolderPicker, ItemBrowser } from './item-browser';
import { ItemDetailsModal, type ItemDetailsTarget } from './item-details-modal';
import { getItemColor, ShapePreview } from './item-visuals';
import { MarkdownView } from './markdown-view';
import { CountPrompt, type CountPromptRequest } from './prompt-modals';
import { ChoiceChip, SheetNote, SheetSection, SmallButton } from './sheet-controls';

const MAX_CELL = 44; // px, the root's cell
const MIN_CELL = 20; // px; narrower than this and the list layout reads better
const PAGE_PADDING = 12; // px
const SIDE_COLUMN_WIDTH = 300; // px of the equipment column beside the grid on a wide page
const ENCUMBRANCE_LABELS = ['Unencumbered', 'Encumbered', 'Heavily Encumbered'];
const ENCUMBRANCE_STATUS_IDS = [null, 'encumbered', 'heavily-encumbered'];

type InventoryViewProps = {
  character: CharacterMeta;
  data: GameData;
  isReadOnly: boolean;
  lookUpRefName: RefNameLookup;
};

// The Inventory page, and the Items list behind the tab on its right edge.
export function InventoryView({ character, data, isReadOnly, lookUpRefName }: InventoryViewProps) {
  const instances = useAppStore(state => state.instances);
  const equipped = useAppStore(state => state.equipped);
  const savedLayout = useAppStore(state => state.equipLayout);
  const db = useAppStore(state => state.db);
  const held = useAppStore(state => state.heldItem);
  const gridId = useAppStore(state => getOpenGridId(state));
  const isListLayout = useAppStore(state => state.inventoryPrefs.isListLayout);
  const screen = useWindowDimensions();
  const [isListOpen, setListOpen] = useState(false);
  const [details, setDetails] = useState<ItemDetailsTarget | null>(null);
  const [countPrompt, setCountPrompt] = useState<CountPromptRequest | null>(null);
  const [equipFor, setEquipFor] = useState<string | null>(null);
  const [fileTemplate, setFileTemplate] = useState<ItemTemplate | null>(null);
  const [pageWidth, setPageWidth] = useState(screen.width);
  const { scroller, scrollViewRef, viewportRef, onScroll } = useBoardScroller();

  const templates = getItemTemplates(db);
  const strength = getCarryingStrength({ character });
  const equipLayout = useMemo(() => getEquipLayout(savedLayout), [savedLayout]);
  const area = useMemo(() => getGridArea({ character, instances, db }, gridId), [character, instances, db, gridId]);

  // The grid can shrink under its items; whatever no longer fits goes to Needs Placement.
  useEffect(() => {
    settleInventoryGrid();
  }, [strength, instances, db]);

  // The page's width less the column beside the grid on a wide page.
  const isSideBySide = pageWidth >= MAX_CELL * GRID_COLS + SIDE_COLUMN_WIDTH + PAGE_PADDING * 3 + EDGE_HANDLE_WIDTH;
  const gridSpace =
    (isSideBySide ? pageWidth - SIDE_COLUMN_WIDTH - PAGE_PADDING : pageWidth) -
    PAGE_PADDING * 2 -
    EDGE_HANDLE_WIDTH -
    2;
  const cellSize = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor(gridSpace / GRID_COLS)));

  const openDetails = (target: ItemDetailsTarget) => setDetails(target);
  const onHeld = () => {
    if (!isEdgeDrawerDocked(screen.width)) setListOpen(false);
  };

  const equipment = (
    <EquipmentPanel
      layout={equipLayout}
      instances={instances}
      templates={templates}
      equipped={equipped}
      isReadOnly={isReadOnly}
      onAskCount={setCountPrompt}
      onOpenInstance={instanceId => openDetails({ kind: 'instance', instanceId })}
    />
  );

  return (
    <View style={styles.page} onLayout={event => setPageWidth(event.nativeEvent.layout.width)}>
      {/* Gesture handler's own scroll view, so a held drag on the grid stops it scrolling. */}
      <View ref={viewportRef} style={styles.scrollFrame}>
        <ScrollView
          ref={scrollViewRef}
          contentContainerStyle={styles.scroll}
          scrollEventThrottle={16}
          onScroll={onScroll}
          keyboardShouldPersistTaps="handled"
        >
          <View style={[styles.columns, isSideBySide && styles.sideBySide]}>
            {isSideBySide ? <View style={styles.sideColumn}>{equipment}</View> : null}
            <View style={styles.mainColumn}>
              <WeightBar
                instances={instances}
                templates={templates}
                strength={strength}
                data={data}
                lookUpRefName={lookUpRefName}
                isListLayout={isListLayout}
              />
              <ContainerTabs gridId={gridId} instances={instances} templates={templates} />
              {held && !isReadOnly ? <HeldBar held={held} templates={templates} /> : null}
              {isListLayout ? (
                <InventoryList
                  gridId={gridId}
                  instances={instances}
                  templates={templates}
                  equippedIds={new Set(Object.values(equipped).filter((id): id is string => !!id))}
                  onOpen={instanceId => openDetails({ kind: 'instance', instanceId })}
                />
              ) : (
                <GridBoard
                  area={area}
                  gridId={gridId}
                  strength={strength}
                  cellSize={cellSize}
                  templates={templates}
                  isReadOnly={isReadOnly}
                  scroller={scroller}
                  onOpen={instanceId => openDetails({ kind: 'instance', instanceId })}
                  onAskCount={setCountPrompt}
                />
              )}
              {!Object.keys(instances).length ? (
                <SheetNote text="Nothing carried yet. Open the Items list at the right edge to add something." />
              ) : null}
              <NeedsPlacement
                gridId={gridId}
                instances={instances}
                templates={templates}
                isReadOnly={isReadOnly}
                onOpen={instanceId => openDetails({ kind: 'instance', instanceId })}
              />
              {isSideBySide ? null : equipment}
            </View>
          </View>
        </ScrollView>
      </View>
      <EdgeDrawer isOpen={isListOpen} onToggle={() => setListOpen(!isListOpen)} name="the item list">
        <ItemBrowser
          templates={templates}
          isReadOnly={isReadOnly}
          heldTemplateId={held && !held.instanceId ? held.templateId : null}
          onOpenTemplate={templateId => openDetails({ kind: 'template', templateId })}
        />
      </EdgeDrawer>
      <ItemDetailsModal
        target={details}
        templates={templates}
        character={character}
        data={data}
        isReadOnly={isReadOnly}
        lookUpRefName={lookUpRefName}
        onClose={() => setDetails(null)}
        onAskCount={setCountPrompt}
        onEquip={instanceId => {
          setDetails(null);
          setEquipFor(instanceId);
        }}
        onFile={template => {
          setDetails(null);
          setFileTemplate(template);
        }}
        onHeld={onHeld}
      />
      <EquipPicker
        instanceId={equipFor}
        layout={equipLayout}
        instances={instances}
        templates={templates}
        equipped={equipped}
        onClose={() => setEquipFor(null)}
      />
      <FolderPicker template={fileTemplate} onClose={() => setFileTemplate(null)} />
      <CountPrompt request={countPrompt} onClose={() => setCountPrompt(null)} />
    </View>
  );
}

// ─── THE SCROLL VIEW ───

// The page's scroll view refs, and the scroller a drag on the grid reads them through.
function useBoardScroller() {
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewportRef = useRef<ComponentRef<typeof View>>(null);
  const offsetRef = useRef(0);
  const scroller = useMemo<BoardScroller>(
    () => ({
      getOffset: () => offsetRef.current,
      scrollBy: dy => {
        offsetRef.current = Math.max(0, offsetRef.current + dy);
        scrollViewRef.current?.scrollTo({ y: offsetRef.current, animated: false });
      },
      measureViewport: onMeasured =>
        viewportRef.current?.measureInWindow((_x, y, _width, height) => onMeasured(y, y + height)),
    }),
    [],
  );
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    offsetRef.current = event.nativeEvent.contentOffset.y;
  };
  return { scroller, scrollViewRef, viewportRef, onScroll };
}

// ─── WEIGHT ───

type WeightBarProps = {
  instances: Parameters<typeof getRoundedCarriedWeight>[0];
  templates: TemplateMap;
  strength: number;
  data: GameData;
  lookUpRefName: RefNameLookup;
  isListLayout: boolean;
};

// Carried against the most carried before Encumbered; a tap shows what each level costs.
// The grid/list switch sits beside it.
function WeightBar({ instances, templates, strength, data, lookUpRefName, isListLayout }: WeightBarProps) {
  const palette = usePalette();
  const [isCardOpen, setCardOpen] = useState(false);
  const carried = getRoundedCarriedWeight(instances, templates);
  const capacity = getCarryingCapacity(strength);
  const level = getEncumbranceLevel(instances, templates, strength);
  const color = [palette.encumbrance.ok, palette.encumbrance.warn, palette.encumbrance.heavy][level];
  return (
    <View style={styles.weightBlock}>
      <View style={styles.weightRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${carried} of ${capacity} lb carried${level ? ', ' + ENCUMBRANCE_LABELS[level] : ''}`}
          accessibilityState={{ expanded: isCardOpen }}
          onPress={() => setCardOpen(!isCardOpen)}
          style={[styles.weight, { borderColor: color, backgroundColor: palette.surface }]}
        >
          <Text style={[styles.weightNumber, { color }]}>
            {carried}
            <Text style={{ color: palette.textDim }}>{` / ${capacity} lb`}</Text>
          </Text>
          {level ? <Text style={[styles.weightLevel, { color }]}>{ENCUMBRANCE_LABELS[level]}</Text> : null}
        </Pressable>
        <View style={styles.layoutSwitch} accessibilityRole="radiogroup" accessibilityLabel="Show the inventory as">
          <ChoiceChip label="Grid" isSelected={!isListLayout} onPress={() => setInventoryListLayout(false)} />
          <ChoiceChip label="List" isSelected={isListLayout} onPress={() => setInventoryListLayout(true)} />
        </View>
      </View>
      {isCardOpen ? <CarryLevels level={level} data={data} lookUpRefName={lookUpRefName} /> : null}
    </View>
  );
}

type CarryLevelsProps = { level: EncumbranceLevel; data: GameData; lookUpRefName: RefNameLookup };

// The three carry levels, the character's marked. Each describes itself in its
// status's own words, so this card and the sheet's chips agree.
function CarryLevels({ level, data, lookUpRefName }: CarryLevelsProps) {
  const palette = usePalette();
  return (
    <View style={[styles.levels, { borderColor: palette.border, backgroundColor: palette.panel }]}>
      {ENCUMBRANCE_LABELS.map((label, i) => {
        const status = data.statuses.find(s => s.id === ENCUMBRANCE_STATUS_IDS[i]);
        return (
          <View key={label} style={[styles.level, { borderLeftColor: i === level ? palette.accent : palette.panel }]}>
            <Text style={[styles.levelName, { color: i === level ? palette.accent : palette.text }]}>
              {label}
              {i === level ? ' (you)' : ''}
            </Text>
            {status ? (
              <MarkdownView source={status.description} lookUpRefName={lookUpRefName} />
            ) : (
              <Text style={{ color: palette.textDim }}>No penalty.</Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

// ─── CONTAINERS AND THE HELD ITEM ───

type ContainerTabsProps = {
  gridId: string | null;
  instances: Parameters<typeof getPlacedContainers>[0];
  templates: TemplateMap;
};

// Inventory, then a tab per container placed in it; hidden with none placed.
function ContainerTabs({ gridId, instances, templates }: ContainerTabsProps) {
  const containers = getPlacedContainers(instances, templates);
  if (!containers.length) return null;
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      <ChoiceChip label="Inventory" isSelected={gridId === null} onPress={() => openInventoryGrid(null)} />
      {containers.map(inst => (
        <ChoiceChip
          key={inst.id}
          label={templates[inst.templateId].name}
          isSelected={gridId === inst.id}
          onPress={() => openInventoryGrid(inst.id)}
        />
      ))}
    </View>
  );
}

// What is being placed, and its Rotate and Done.
function HeldBar({ held, templates }: { held: HeldItem; templates: TemplateMap }) {
  const palette = usePalette();
  const name = templates[held.templateId]?.name ?? 'Item';
  return (
    <View
      style={[styles.held, { borderColor: palette.accent, backgroundColor: palette.surface }]}
      accessibilityLiveRegion="polite"
    >
      <Text style={[styles.heldText, { color: palette.text }]} numberOfLines={2}>
        {held.instanceId ? `Moving ${name}: tap where it goes.` : `Placing ${name}: tap a spot.`}
      </Text>
      <SmallButton label="Rotate" hint="Turns it a quarter" onPress={rotateHeldItem} />
      <SmallButton label={held.instanceId ? 'Cancel' : 'Done'} onPress={releaseHeldItem} />
    </View>
  );
}

// ─── THE GRID ───

type GridBoardProps = {
  area: GridArea;
  gridId: string | null;
  strength: number;
  cellSize: number;
  templates: TemplateMap;
  isReadOnly: boolean;
  scroller: BoardScroller;
  onOpen: (instanceId: string) => void;
  onAskCount: (request: CountPromptRequest) => void;
};

// The open grid with its zones (the main one) and the store's moves wired in.
function GridBoard({
  area,
  gridId,
  strength,
  cellSize,
  templates,
  isReadOnly,
  scroller,
  onOpen,
  onAskCount,
}: GridBoardProps) {
  const instances = useAppStore(state => state.instances);
  const equipped = useAppStore(state => state.equipped);
  const db = useAppStore(state => state.db);
  const held = useAppStore(state => state.heldItem);
  const equippedIds = new Set(Object.values(equipped).filter((id): id is string => !!id));
  const normalRows = getNormalRows(strength);
  const visible =
    gridId === null
      ? getMainGridVisibleRows(instances, templates, area.grid.length, normalRows)
      : { visibleRows: area.grid.length, fadeFromRow: area.grid.length };

  const placeHeld = (row: number, col: number) => {
    if (!held) return;
    const template = templates[held.templateId];
    if (held.instanceId || !isStackable(template)) {
      placeHeldItem(row, col);
      return;
    }
    const size = getItemStackSize(template);
    onAskCount({
      title: `Place ${template.name}`,
      text: `How many? (a stack holds ${size})`,
      confirmLabel: 'Place',
      initial: size,
      max: size,
      onConfirm: count => placeHeldItem(row, col, count),
    });
  };

  if (!area.grid.length) {
    return <SheetNote text="With a Strength of 0 there is no room to carry anything." />;
  }
  return (
    <InventoryBoard
      area={area}
      visibleRows={visible.visibleRows}
      zones={gridId === null ? { normalRows, fadeFromRow: visible.fadeFromRow } : null}
      cellSize={cellSize}
      instances={instances}
      templates={templates}
      equippedIds={equippedIds}
      held={held}
      isReadOnly={isReadOnly}
      scroller={scroller}
      getHeldSpot={(row, col) => (held ? getHeldItemSpot({ db }, held, area, row, col) : { row, col })}
      canPlaceHeld={(row, col) => !!held && canPlaceHeldItem(useAppStore.getState(), held, row, col)}
      canDrop={(instanceId, rotation, row, col) =>
        canPlaceHeldItem(
          useAppStore.getState(),
          { templateId: instances[instanceId]?.templateId ?? '', instanceId, rotation },
          row,
          col,
        )
      }
      onTapItem={onOpen}
      onPlaceHeld={placeHeld}
      onDrop={dropDraggedInstance}
      onRotateHeld={rotateHeldItem}
      onReleaseHeld={releaseHeldItem}
    />
  );
}

// ─── THE LIST ───

type InventoryListProps = {
  gridId: string | null;
  instances: Parameters<typeof getInventoryListInstances>[0];
  templates: TemplateMap;
  equippedIds: ReadonlySet<string>;
  onOpen: (instanceId: string) => void;
};

// What is placed in the open grid as rows: name, count, weight and worth.
function InventoryList({ gridId, instances, templates, equippedIds, onOpen }: InventoryListProps) {
  const palette = usePalette();
  const rows = getInventoryListInstances(instances, templates, gridId);
  if (!rows.length) return <SheetNote text="Nothing here yet. Pick an item from the Items list to add it." />;
  return (
    <View style={[styles.list, { borderColor: palette.border }]}>
      {rows.map(inst => {
        const template = templates[inst.templateId];
        return (
          <Pressable
            key={inst.id}
            accessibilityRole="button"
            onPress={() => onOpen(inst.id)}
            style={({ pressed }) => [styles.listRow, { borderBottomColor: palette.border }, pressed && styles.pressed]}
          >
            <View style={[styles.swatch, { backgroundColor: getItemColor(palette, template) }]} />
            <Text style={[styles.listName, { color: palette.text }]} numberOfLines={2}>
              {template.name}
              {equippedIds.has(inst.id) ? ' ⚔' : ''}
            </Text>
            <Text style={[styles.listCell, { color: palette.textDim }]}>
              ×{isStackable(template) ? inst.stackCount : 1}
            </Text>
            <Text style={[styles.listCell, { color: palette.textDim }]}>
              {formatWeight(getInstanceWeight(inst, template))} lb
            </Text>
            <Text style={[styles.listValue, { color: palette.textDim }]}>
              {formatCost(getInstanceValue(inst, template))}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// ─── NEEDS PLACEMENT ───

type NeedsPlacementProps = {
  gridId: string | null;
  instances: Parameters<typeof getStashedInGrid>[0];
  templates: TemplateMap;
  isReadOnly: boolean;
  onOpen: (instanceId: string) => void;
};

// The open grid's unplaced items, with Stash All and Delete All; hidden while it has neither.
function NeedsPlacement({ gridId, instances, templates, isReadOnly, onOpen }: NeedsPlacementProps) {
  const palette = usePalette();
  const stashed = getStashedInGrid(instances, gridId).filter(inst => templates[inst.templateId]);
  const hasPlaced = getPlacedInGrid(instances, gridId).length > 0;
  if (!stashed.length && !hasPlaced) return null;
  const deleteAll = async () => {
    const n = stashed.length;
    if (await confirmAction(`Delete all ${n} stashed item${n > 1 ? 's' : ''}? This cannot be undone.`, 'Delete')) {
      removeOpenGridStash();
    }
  };
  return (
    <SheetSection
      title={stashed.length ? `Needs Placement (${stashed.length})` : 'Needs Placement'}
      action={
        isReadOnly ? null : (
          <View style={styles.tabs}>
            {stashed.length ? <SmallButton label="Delete All" onPress={() => void deleteAll()} /> : null}
            <SmallButton
              label="Stash All"
              hint="Moves everything placed here into Needs Placement"
              isDisabled={!hasPlaced}
              onPress={stashOpenGrid}
            />
          </View>
        )
      }
    >
      {stashed.length ? (
        <View style={styles.stash}>
          {stashed.map(inst => {
            const template = templates[inst.templateId];
            const color = getItemColor(palette, template);
            return (
              <Pressable
                key={inst.id}
                accessibilityRole="button"
                accessibilityHint="Opens its card, where it can be placed"
                onPress={() => onOpen(inst.id)}
                style={({ pressed }) => [
                  styles.stashCard,
                  { borderColor: palette.border, backgroundColor: palette.surface },
                  pressed && styles.pressed,
                ]}
              >
                <ShapePreview shape={isStackable(template) ? [[1]] : template.shape} color={color} cellSize={9} />
                <Text style={[styles.stashName, { color: palette.text }]} numberOfLines={2}>
                  {template.name}
                  {inst.stackCount > 1 ? ` ×${inst.stackCount}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <SheetNote text="Everything here is placed." />
      )}
    </SheetSection>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, flexDirection: 'row' },
  scrollFrame: { flex: 1 },
  // The right padding keeps the grid clear of the item list's edge tab.
  scroll: { padding: PAGE_PADDING, paddingRight: PAGE_PADDING + EDGE_HANDLE_WIDTH, alignItems: 'center' },
  columns: { width: '100%', gap: PAGE_PADDING },
  sideBySide: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'center' },
  sideColumn: { width: SIDE_COLUMN_WIDTH },
  mainColumn: { gap: 10, flexShrink: 1, width: '100%', maxWidth: MAX_CELL * GRID_COLS + 2, alignSelf: 'center' },
  weightBlock: { gap: 6 },
  weightRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  weight: { borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 5 },
  weightNumber: { fontSize: 17, fontWeight: '700' },
  weightLevel: { fontSize: 12, fontWeight: '700' },
  layoutSwitch: { flexDirection: 'row', gap: 6 },
  levels: { borderWidth: 1, borderRadius: 6, padding: 10, gap: 8 },
  level: { borderLeftWidth: 3, paddingLeft: 8, gap: 2 },
  levelName: { fontSize: 15, fontWeight: '700' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  held: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1.5, borderRadius: 6, padding: 8 },
  heldText: { flex: 1, fontSize: 14, fontWeight: '600' },
  list: { borderWidth: 1, borderRadius: 6 },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  pressed: { opacity: 0.7 },
  swatch: { width: 5, alignSelf: 'stretch', borderRadius: 2 },
  listName: { flex: 1, fontSize: 15, fontWeight: '600' },
  listCell: { fontSize: 13, minWidth: 40, textAlign: 'right' },
  listValue: { fontSize: 13, minWidth: 56, textAlign: 'right' },
  stash: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stashCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 6,
    padding: 8,
    maxWidth: 240,
  },
  stashName: { fontSize: 14, fontWeight: '600', flexShrink: 1 },
});
