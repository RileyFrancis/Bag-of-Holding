// ─── item-visuals.tsx ───
// How an item is drawn: its colour, a small preview of its shape, and the item
// itself as it lies on a grid (filled cells edged in its rarity, the name across
// its widest row, a stack count and an equipped mark). Ported from the root
// render-grid.js and the Browse card's shape preview.
import { StyleSheet, Text, View } from 'react-native';

import { isSpoiledItem } from '@/core/item-details.ts';
import type { ItemTemplate, Shape } from '@/core/item-types.ts';
import { getBottomRightFilledCell, getShapeDims, normalizeShape } from '@/core/shapes.ts';
import { isDarkPalette, withAlpha, type Palette } from '@/theme/palette';

const PREVIEW_MAX_CELLS = 6; // a preview is clipped to this many cells each way
const LABEL_FONT_SHARE = 0.21; // label size as a share of the cell
const LABEL_FONT_MIN = 7; // px

// The colour an item is drawn in: its rarity's, or the rot tint for spoiled food.
export function getItemColor(palette: Palette, template: ItemTemplate | undefined): string {
  if (isSpoiledItem(template)) return palette.spoiled;
  return palette.rarity[template?.rarity ?? 'common'] ?? palette.rarity.common;
}

type ShapePreviewProps = { shape: Shape; color: string; cellSize?: number };

// A small picture of a shape, trimmed to its filled cells.
export function ShapePreview({ shape, color, cellSize = 7 }: ShapePreviewProps) {
  const palette = getEmptyPreviewCellColor(color);
  const trimmed = normalizeShape(shape);
  const rows = Math.min(trimmed.length, PREVIEW_MAX_CELLS);
  const cols = Math.min(trimmed[0].length, PREVIEW_MAX_CELLS);
  return (
    <View style={{ width: cols * (cellSize + 1), gap: 1 }} accessibilityElementsHidden>
      {Array.from({ length: rows }, (_, r) => (
        <View key={r} style={styles.previewRow}>
          {Array.from({ length: cols }, (_, c) => (
            <View
              key={c}
              style={{
                width: cellSize,
                height: cellSize,
                borderRadius: 1,
                backgroundColor: trimmed[r]?.[c] ? color : palette,
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

// An empty preview cell is the item's colour, faint.
function getEmptyPreviewCellColor(color: string): string {
  return color.startsWith('#') ? withAlpha(color, 0.12) : 'transparent';
}

type PlacedItemProps = {
  template: ItemTemplate;
  shape: Shape;
  cellSize: number;
  palette: Palette;
  stackCount?: number;
  isEquipped?: boolean;
  // Drawn faint: the item is being dragged away from here.
  isDimmed?: boolean;
};

// One item as it lies on a grid, sized to its bounding box. Only the filled cells
// are drawn, each edged in the item's colour where it meets the outside.
export function PlacedItem({ template, shape, cellSize, palette, stackCount, isEquipped, isDimmed }: PlacedItemProps) {
  const color = getItemColor(palette, template);
  const fill = withAlpha(color, isDarkPalette(palette) ? 0.35 : 0.26);
  const { rows, cols } = getShapeDims(shape);
  const isFilled = (r: number, c: number) => !!shape[r]?.[c];
  const labelRow = getLabelRow(shape);
  const firstCol = shape[labelRow].findIndex(Boolean);
  const lastCol = shape[labelRow].length - 1 - [...shape[labelRow]].reverse().findIndex(Boolean);
  const badge = getBottomRightFilledCell(shape);
  const fontSize = Math.max(LABEL_FONT_MIN, Math.round(cellSize * LABEL_FONT_SHARE));

  return (
    <View
      style={{ width: cols * cellSize, height: rows * cellSize, opacity: isDimmed ? 0.25 : 1 }}
      pointerEvents="none"
    >
      {shape.flatMap((row, r) =>
        row.map((cell, c) =>
          cell ? (
            <View
              key={`${r}-${c}`}
              style={[
                styles.cell,
                {
                  left: c * cellSize,
                  top: r * cellSize,
                  width: cellSize,
                  height: cellSize,
                  backgroundColor: fill,
                  borderTopColor: isFilled(r - 1, c) ? palette.itemInnerBorder : color,
                  borderBottomColor: isFilled(r + 1, c) ? palette.itemInnerBorder : color,
                  borderLeftColor: isFilled(r, c - 1) ? palette.itemInnerBorder : color,
                  borderRightColor: isFilled(r, c + 1) ? palette.itemInnerBorder : color,
                },
              ]}
            />
          ) : null,
        ),
      )}
      <View
        style={[
          styles.label,
          {
            left: firstCol * cellSize,
            top: labelRow * cellSize,
            width: (lastCol - firstCol + 1) * cellSize,
            height: cellSize,
          },
        ]}
      >
        <Text
          style={{
            color: palette.itemLabel,
            fontSize,
            lineHeight: fontSize * 1.15,
            fontWeight: '700',
            textAlign: 'center',
          }}
          numberOfLines={2}
        >
          {template.name}
        </Text>
      </View>
      {stackCount && stackCount > 1 ? (
        <Text
          style={[
            styles.badge,
            {
              color: palette.itemLabel,
              fontSize,
              right: (cols - badge.col - 1) * cellSize + 3,
              bottom: (rows - badge.row - 1) * cellSize + 2,
            },
          ]}
        >
          {stackCount}
        </Text>
      ) : null}
      {isEquipped ? (
        <Text
          style={[
            styles.badge,
            { color: palette.itemLabel, fontSize, left: firstCol * cellSize + 3, top: labelRow * cellSize + 1 },
          ]}
        >
          ⚔
        </Text>
      ) : null}
    </View>
  );
}

// The widest filled row (the middle one of a tie), where the name fits best and
// is sure to sit on the item itself.
function getLabelRow(shape: Shape): number {
  const counts = shape.map(row => row.reduce((sum, cell) => sum + cell, 0));
  const widest = Math.max(...counts);
  const candidates = counts.flatMap((n, r) => (n === widest ? [r] : []));
  return candidates[Math.floor(candidates.length / 2)];
}

const styles = StyleSheet.create({
  previewRow: { flexDirection: 'row', gap: 1 },
  cell: { position: 'absolute', borderWidth: 1.5 },
  label: { position: 'absolute', alignItems: 'center', justifyContent: 'center', padding: 1, overflow: 'hidden' },
  badge: { position: 'absolute', fontWeight: '900' },
});
