// ─── inventory-board.tsx ───
// One inventory grid on screen: its carry zones, the items on it, and the
// gestures. A tap opens an item, or puts the held item down; holding an item
// picks it up to drag, its ghost snapping to the cells it would land on. Ported
// from the root render-grid.js, interaction-drag.js and drag-scroll.js.
//
// The grid passed in is authoritative; everything drawn here is only a picture
// of it, rebuilt from the instances on every change.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  useHoverGesture,
  usePanGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';

import type { InstanceMap, TemplateMap } from '@/core/inventory-grid.ts';
import { getInstanceAtCell, getInstanceShape, type GridArea } from '@/core/inventory.ts';
import type { ItemTemplate, Shape } from '@/core/item-types.ts';
import { getRotatedAnchorCW, getRotatedShape, getShapeCells } from '@/core/shapes.ts';
import { isStackable } from '@/core/stacking.ts';
import type { HeldItem } from '@/state/app-store';
import { usePalette, withAlpha, type Palette } from '@/theme/palette';

import { PlacedItem } from './item-visuals';

const HOLD_TO_DRAG_MS = 220; // a press held this long picks an item up
const EDGE_SCROLL_ZONE = 56; // px from the scroll view's edge where a drag pulls it along
const EDGE_SCROLL_MAX_SPEED = 14; // px per frame at the very edge
const MISS_FLASH_MS = 700; // how long a refused tap shows its red ghost
const FADE_STEPS = 4; // rows the bottom fades out over

// What the board needs from the scroll view around it, so a drag near its edge
// can pull it along. Offsets and the viewport are in screen pixels.
export type BoardScroller = {
  getOffset: () => number;
  scrollBy: (dy: number) => void;
  // The scroll view's top and bottom on screen.
  measureViewport: (onMeasured: (top: number, bottom: number) => void) => void;
};

export type BoardZones = { normalRows: number; fadeFromRow: number };

type InventoryBoardProps = {
  area: GridArea;
  visibleRows: number;
  // The main grid's carry zones and fade; a container has neither.
  zones: BoardZones | null;
  cellSize: number;
  instances: InstanceMap;
  templates: TemplateMap;
  equippedIds: ReadonlySet<string>;
  held: HeldItem | null;
  isReadOnly: boolean;
  scroller: BoardScroller | null;
  // Where the held item's shape would sit for a tap on (row, col), and whether it can.
  getHeldSpot: (row: number, col: number) => { row: number; col: number };
  canPlaceHeld: (row: number, col: number) => boolean;
  canDrop: (instanceId: string, rotation: number, row: number, col: number) => boolean;
  onTapItem: (instanceId: string) => void;
  onPlaceHeld: (row: number, col: number) => void;
  onDrop: (instanceId: string, rotation: number, row: number, col: number) => void;
  onRotateHeld: () => void;
  onReleaseHeld: () => void;
};

type Drag = {
  instanceId: string;
  rotation: number;
  // The cell of the item under the finger, from its top-left.
  anchorRow: number;
  anchorCol: number;
  // The board's top-left on screen when the drag began, and the scroll offset then.
  originX: number;
  originY: number;
  scrollStart: number;
  pointerX: number;
  pointerY: number;
};

type Ghost = { shape: Shape; template: ItemTemplate; rotation: number; row: number; col: number; isValid: boolean };

// One grid, drawn and handled. Gestures run on the JS thread: every frame they
// change is a snapped cell, so React redraws only when the ghost moves a cell.
export function InventoryBoard(props: InventoryBoardProps) {
  const { area, visibleRows, zones, cellSize, instances, templates, equippedIds, held, isReadOnly } = props;
  const palette = usePalette();
  const width = area.cols * cellSize;
  const height = visibleRows * cellSize;

  // ─── DRAG ───
  const dragRef = useRef<Drag | null>(null);
  const viewportRef = useRef<{ top: number; bottom: number } | null>(null);
  const [dragGhost, setDragGhost] = useState<Ghost | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  // Gesture callbacks read the latest props through this, so they needn't be rebuilt each render.
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const getCellAt = (drag: Drag) => {
    const scrolled = (propsRef.current.scroller?.getOffset() ?? 0) - drag.scrollStart;
    return {
      row: Math.floor((drag.pointerY - (drag.originY - scrolled)) / cellSize),
      col: Math.floor((drag.pointerX - drag.originX) / cellSize),
    };
  };

  // Redraws the ghost where the drag now aims; only a change of cell or turn re-renders.
  const refreshDragGhost = () => {
    const drag = dragRef.current;
    if (!drag) return;
    const instance = propsRef.current.instances[drag.instanceId];
    const template = instance && propsRef.current.templates[instance.templateId];
    if (!template) return;
    const cell = getCellAt(drag);
    const next: Ghost = {
      shape: getRotatedShape(template.shape, drag.rotation),
      template,
      rotation: drag.rotation,
      row: cell.row - drag.anchorRow,
      col: cell.col - drag.anchorCol,
      isValid: false,
    };
    next.isValid = propsRef.current.canDrop(drag.instanceId, drag.rotation, next.row, next.col);
    setDragGhost(previous => (previous && isSameGhost(previous, next) ? previous : next));
  };

  const endDrag = () => {
    dragRef.current = null;
    viewportRef.current = null;
    setDragGhost(null);
    setDraggedId(null);
  };

  // Near the scroll view's edge a held drag pulls it along, faster the closer it gets.
  useEffect(() => {
    if (!draggedId) return;
    let frame = 0;
    const step = () => {
      const drag = dragRef.current;
      const viewport = viewportRef.current;
      const scroller = propsRef.current.scroller;
      if (drag && viewport && scroller) {
        const fromTop = drag.pointerY - viewport.top;
        const fromBottom = viewport.bottom - drag.pointerY;
        let dy = 0;
        if (fromTop < EDGE_SCROLL_ZONE) dy = -EDGE_SCROLL_MAX_SPEED * (1 - Math.max(0, fromTop) / EDGE_SCROLL_ZONE);
        else if (fromBottom < EDGE_SCROLL_ZONE) {
          dy = EDGE_SCROLL_MAX_SPEED * (1 - Math.max(0, fromBottom) / EDGE_SCROLL_ZONE);
        }
        if (dy) {
          scroller.scrollBy(dy);
          refreshDragGhost();
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // refreshDragGhost reads only refs, so the loop needn't restart for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draggedId]);

  const pan = usePanGesture({
    enabled: !isReadOnly && !held,
    activateAfterLongPress: HOLD_TO_DRAG_MS,
    runOnJS: true,
    onActivate: event => {
      const row = Math.floor(event.y / cellSize);
      const col = Math.floor(event.x / cellSize);
      const instanceId = getInstanceAtCell(propsRef.current.area, row, col);
      const instance = instanceId ? propsRef.current.instances[instanceId] : null;
      if (!instanceId || !instance) return;
      dragRef.current = {
        instanceId,
        rotation: instance.rotation ?? 0,
        anchorRow: row - (instance.row as number),
        anchorCol: col - (instance.col as number),
        originX: event.absoluteX - event.x,
        originY: event.absoluteY - event.y,
        scrollStart: propsRef.current.scroller?.getOffset() ?? 0,
        pointerX: event.absoluteX,
        pointerY: event.absoluteY,
      };
      propsRef.current.scroller?.measureViewport((top, bottom) => {
        if (dragRef.current) viewportRef.current = { top, bottom };
      });
      setDraggedId(instanceId);
      refreshDragGhost();
    },
    onUpdate: event => {
      const drag = dragRef.current;
      if (!drag) return;
      drag.pointerX = event.absoluteX;
      drag.pointerY = event.absoluteY;
      refreshDragGhost();
    },
    onDeactivate: event => {
      const drag = dragRef.current;
      if (drag && !event.canceled) {
        const cell = getCellAt(drag);
        propsRef.current.onDrop(drag.instanceId, drag.rotation, cell.row - drag.anchorRow, cell.col - drag.anchorCol);
      }
      endDrag();
    },
    onFinalize: () => {
      if (dragRef.current) endDrag();
    },
  });

  // ─── TAPS AND HOVER ───
  const [previewCell, setPreviewCell] = useState<{ row: number; col: number } | null>(null);
  const missTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(missTimer.current ?? undefined), []);

  const tap = useTapGesture({
    runOnJS: true,
    onActivate: event => {
      const row = Math.floor(event.y / cellSize);
      const col = Math.floor(event.x / cellSize);
      const current = propsRef.current;
      if (current.held) {
        if (current.isReadOnly) return;
        const spot = current.getHeldSpot(row, col);
        if (current.canPlaceHeld(spot.row, spot.col)) {
          current.onPlaceHeld(spot.row, spot.col);
          return;
        }
        // A refused spot flashes red where it was tried.
        setPreviewCell({ row, col });
        clearTimeout(missTimer.current ?? undefined);
        missTimer.current = setTimeout(() => setPreviewCell(null), MISS_FLASH_MS);
        return;
      }
      const instanceId = getInstanceAtCell(current.area, row, col);
      if (instanceId) current.onTapItem(instanceId);
    },
  });

  // A mouse over the board shows where the held item would go.
  const hover = useHoverGesture({
    enabled: !!held,
    runOnJS: true,
    onUpdate: event => {
      const row = Math.floor(event.y / cellSize);
      const col = Math.floor(event.x / cellSize);
      setPreviewCell(previous => (previous?.row === row && previous?.col === col ? previous : { row, col }));
    },
    onDeactivate: () => setPreviewCell(null),
  });

  const gesture = useSimultaneousGestures(useCompetingGestures(pan, tap), hover);

  // ─── KEYS (WEB) ───
  // R turns the held or dragged item; Escape lets go of a held one.
  useEffect(() => {
    if (Platform.OS !== 'web' || (!held && !draggedId)) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select')) return;
      if (event.key === 'Escape' && propsRef.current.held) propsRef.current.onReleaseHeld();
      if (event.key !== 'r' && event.key !== 'R') return;
      const drag = dragRef.current;
      if (!drag) {
        propsRef.current.onRotateHeld();
        return;
      }
      const instance = propsRef.current.instances[drag.instanceId];
      const template = instance && propsRef.current.templates[instance.templateId];
      if (!template) return;
      const rows = getRotatedShape(template.shape, drag.rotation).length;
      const anchor = getRotatedAnchorCW(drag.anchorRow, drag.anchorCol, rows);
      drag.anchorRow = anchor.row;
      drag.anchorCol = anchor.col;
      drag.rotation = (drag.rotation + 1) % 4;
      refreshDragGhost();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, draggedId]);

  // ─── THE GHOST ───
  let ghost: Ghost | null = dragGhost;
  if (!ghost && held && previewCell) {
    const template = templates[held.templateId];
    if (template) {
      const spot = props.getHeldSpot(previewCell.row, previewCell.col);
      ghost = {
        shape: getRotatedShape(template.shape, held.rotation),
        template,
        rotation: held.rotation,
        row: spot.row,
        col: spot.col,
        isValid: props.canPlaceHeld(spot.row, spot.col),
      };
    }
  }

  // Drawn only where the grid counts it, so the picture can't disagree with the occupancy.
  const idsOnGrid = new Set(area.grid.flat().filter((id): id is string => !!id));
  const placed = [...idsOnGrid].flatMap(id => (instances[id] ? [instances[id]] : []));

  return (
    // pan-y leaves vertical swipes to the browser on a touch screen, so the page still scrolls on the web.
    <GestureDetector gesture={gesture} touchAction="pan-y" userSelect="none">
      <View style={[styles.board, { width, height, borderColor: palette.border2 }]} accessibilityLabel="Inventory grid">
        <BoardGround area={area} visibleRows={visibleRows} zones={zones} cellSize={cellSize} palette={palette} />
        {placed.map(inst => {
          const template = templates[inst.templateId];
          if (!template) return null;
          return (
            <View
              key={inst.id}
              style={[styles.placed, { left: (inst.col as number) * cellSize, top: (inst.row as number) * cellSize }]}
              pointerEvents="none"
            >
              <PlacedItem
                template={template}
                shape={getInstanceShape(inst, template)}
                cellSize={cellSize}
                palette={palette}
                stackCount={isStackable(template) ? inst.stackCount : undefined}
                isEquipped={equippedIds.has(inst.id)}
                isDimmed={inst.id === draggedId || inst.id === held?.instanceId}
              />
            </View>
          );
        })}
        {zones ? (
          <BoardFade zones={zones} visibleRows={visibleRows} width={width} cellSize={cellSize} palette={palette} />
        ) : null}
        {ghost ? <GhostView ghost={ghost} cellSize={cellSize} palette={palette} area={area} /> : null}
      </View>
    </GestureDetector>
  );
}

function isSameGhost(a: Ghost, b: Ghost): boolean {
  return a.row === b.row && a.col === b.col && a.rotation === b.rotation && a.isValid === b.isValid;
}

type BoardGroundProps = {
  area: GridArea;
  visibleRows: number;
  zones: BoardZones | null;
  cellSize: number;
  palette: Palette;
};

// The cells: a band per carry zone with its own ruling, and a heavier line where each zone starts.
function BoardGround({ area, visibleRows, zones, cellSize, palette }: BoardGroundProps) {
  const { zones: colors } = palette;
  const normal = zones?.normalRows ?? visibleRows;
  const bands = [
    { from: 0, to: normal, bg: colors.normalBg, line: colors.normalLine, boundary: null },
    { from: normal, to: normal * 2, bg: colors.encBg, line: colors.encLine, boundary: colors.encBoundary },
    { from: normal * 2, to: visibleRows, bg: colors.heavyBg, line: colors.heavyLine, boundary: colors.heavyBoundary },
  ]
    .map(band => ({ ...band, to: Math.min(band.to, visibleRows) }))
    .filter(band => band.to > band.from);

  return (
    <>
      {bands.map(band => (
        <View
          key={band.from}
          style={[
            styles.band,
            { top: band.from * cellSize, height: (band.to - band.from) * cellSize, backgroundColor: band.bg },
          ]}
        >
          {Array.from({ length: band.to - band.from - 1 }, (_, i) => (
            <View key={`r${i}`} style={[styles.hLine, { top: (i + 1) * cellSize, backgroundColor: band.line }]} />
          ))}
          {Array.from({ length: area.cols - 1 }, (_, i) => (
            <View key={`c${i}`} style={[styles.vLine, { left: (i + 1) * cellSize, backgroundColor: band.line }]} />
          ))}
          {band.boundary ? (
            <View style={[styles.boundary, { backgroundColor: withAlpha(band.boundary, 0.65) }]} />
          ) : null}
        </View>
      ))}
    </>
  );
}

type BoardFadeProps = { zones: BoardZones; visibleRows: number; width: number; cellSize: number; palette: Palette };

// The rows past the lowest item fade into the panel: the grid goes on, but nothing is there yet.
function BoardFade({ zones, visibleRows, width, cellSize, palette }: BoardFadeProps) {
  const rows = visibleRows - zones.fadeFromRow;
  if (rows <= 0) return null;
  return (
    <View style={[styles.fade, { top: zones.fadeFromRow * cellSize, width }]} pointerEvents="none">
      {Array.from({ length: rows }, (_, i) => (
        <View
          key={i}
          style={{
            height: cellSize,
            backgroundColor: withAlpha(palette.panel, (i + 1) / (Math.max(rows, FADE_STEPS) + 1)),
          }}
        />
      ))}
    </View>
  );
}

type GhostViewProps = { ghost: Ghost; cellSize: number; palette: Palette; area: GridArea };

// Where the item would land: the cells lit green or red, the item faint over them.
function GhostView({ ghost, cellSize, palette, area }: GhostViewProps) {
  const fill = ghost.isValid ? palette.ghostValid : palette.ghostInvalid;
  const cells = getShapeCells(ghost.shape, ghost.row, ghost.col).filter(
    ({ row, col }) => row >= 0 && col >= 0 && col < area.cols && row < area.grid.length,
  );
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {cells.map(({ row, col }) => (
        <View
          key={`${row}-${col}`}
          style={[
            styles.ghostCell,
            { left: col * cellSize, top: row * cellSize, width: cellSize, height: cellSize, backgroundColor: fill },
          ]}
        />
      ))}
      <View style={[styles.placed, { left: ghost.col * cellSize, top: ghost.row * cellSize, opacity: 0.6 }]}>
        <PlacedItem template={ghost.template} shape={ghost.shape} cellSize={cellSize} palette={palette} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  board: { position: 'relative', borderWidth: 1, overflow: 'hidden', alignSelf: 'center' },
  band: { position: 'absolute', left: 0, right: 0 },
  hLine: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth },
  vLine: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth },
  boundary: { position: 'absolute', top: 0, left: 0, right: 0, height: 2 },
  placed: { position: 'absolute' },
  fade: { position: 'absolute', left: 0 },
  ghostCell: { position: 'absolute' },
});
