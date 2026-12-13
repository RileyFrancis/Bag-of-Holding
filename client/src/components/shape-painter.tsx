// ─── shape-painter.tsx ───
// Draws an item's shape cell by cell: tap or drag across the canvas to paint, and
// a stroke that starts on a filled cell erases. Ported from the root
// shape-painter.js. The canvas grows as it is painted into; during a stroke the
// grown canvas is shifted back so the cells under the finger stay put.
import { useRef, useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';

import {
  createPainterCanvas,
  getPainterResult,
  isPainterCellAllowed,
  paintPainterCell,
  SHAPE_MAX_CELLS,
} from '@/core/item-editor.ts';
import type { Shape } from '@/core/item-types.ts';
import { usePalette } from '@/theme/palette';

import { ModalCard, SmallButton } from './sheet-controls';

const MAX_PAINTER_CELL = 30; // px, the root's painter cell
const MIN_PAINTER_CELL = 18; // px
const PAINTER_SPAN = SHAPE_MAX_CELLS + 4; // cells the widest canvas reaches, with its margins

type ShapePainterProps = { shape: Shape | null; color: string; onDone: (shape: Shape) => void; onClose: () => void };

// The painter in a dialog; null `shape` keeps it closed. Keyed by its caller, so it opens fresh.
export function ShapePainter({ shape, color, onDone, onClose }: ShapePainterProps) {
  const palette = usePalette();
  const screen = useWindowDimensions();
  const [canvas, setCanvas] = useState<Shape>(() => createPainterCanvas(shape ?? [[1]]));
  // How far growth during this stroke moved the old cells; undone when the stroke ends.
  const [shift, setShift] = useState({ top: 0, left: 0 });
  const strokeRef = useRef<{ value: 0 | 1; canvas: Shape; shift: { top: number; left: number } } | null>(null);
  const cellSize = Math.max(
    MIN_PAINTER_CELL,
    Math.min(MAX_PAINTER_CELL, Math.floor((Math.min(screen.width, 560) - 80) / PAINTER_SPAN)),
  );
  const result = getPainterResult(canvas);

  const paintAt = (x: number, y: number) => {
    const stroke = strokeRef.current;
    if (!stroke) return;
    const row = Math.floor(y / cellSize) + stroke.shift.top;
    const col = Math.floor(x / cellSize) + stroke.shift.left;
    const painted = paintPainterCell(stroke.canvas, row, col, stroke.value);
    if (!painted) return;
    stroke.canvas = painted.canvas;
    stroke.shift = { top: stroke.shift.top + painted.top, left: stroke.shift.left + painted.left };
    setCanvas(painted.canvas);
    setShift(stroke.shift);
  };

  const stroke = usePanGesture({
    minDistance: 0,
    runOnJS: true,
    onBegin: event => {
      const row = Math.floor(event.y / cellSize);
      const col = Math.floor(event.x / cellSize);
      strokeRef.current = { value: canvas[row]?.[col] ? 0 : 1, canvas, shift: { top: 0, left: 0 } };
      paintAt(event.x, event.y);
    },
    onUpdate: event => paintAt(event.x, event.y),
    onFinalize: () => {
      strokeRef.current = null;
      setShift({ top: 0, left: 0 });
    },
  });

  if (!shape) return null;
  return (
    <ModalCard
      isVisible
      title="Edit Shape"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Clear" onPress={() => setCanvas(createPainterCanvas([[0]]))} />
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton
            label="Done"
            isPrimary
            isDisabled={!result.weight}
            hint={result.weight ? undefined : 'Paint at least one cell'}
            onPress={() => onDone(result.shape)}
          />
        </>
      }
    >
      <Text style={{ color: palette.textDim }}>
        Tap or drag to paint cells; start on a filled cell to erase. Up to {SHAPE_MAX_CELLS} cells each way.
      </Text>
      <View style={[styles.frame, { minHeight: canvas.length * cellSize }]}>
        <GestureDetector gesture={stroke} touchAction="none" userSelect="none">
          <View
            accessibilityLabel={`Shape canvas, ${result.weight} cells painted`}
            style={{
              width: canvas[0].length * cellSize,
              height: canvas.length * cellSize,
              transform: [{ translateX: -shift.left * cellSize }, { translateY: -shift.top * cellSize }],
            }}
          >
            {canvas.map((row, r) =>
              row.map((cell, c) => (
                <View
                  key={`${r}-${c}`}
                  style={[
                    styles.cell,
                    {
                      left: c * cellSize,
                      top: r * cellSize,
                      width: cellSize,
                      height: cellSize,
                      borderColor: palette.border,
                      backgroundColor: cell
                        ? color
                        : isPainterCellAllowed(canvas, r, c)
                          ? palette.field
                          : palette.surface,
                    },
                  ]}
                />
              )),
            )}
          </View>
        </GestureDetector>
      </View>
      <Text style={[styles.readout, { color: palette.text }]}>
        Weight: {result.weight} lb · Size: {result.size}
      </Text>
    </ModalCard>
  );
}

const styles = StyleSheet.create({
  frame: { alignItems: 'center', justifyContent: 'center', paddingVertical: 4 },
  cell: { position: 'absolute', borderWidth: StyleSheet.hairlineWidth },
  readout: { fontSize: 14, fontWeight: '600', textAlign: 'center' },
});
