// ─── shapes.ts ───
// Item shape math: rotation, cell coordinates, bounding boxes.
import type { Shape } from './item-types.ts';

export type GridCell = { row: number; col: number };

// Number of filled cells in a shape.
export function getShapeCellCount(shape: Shape): number {
  return shape.reduce((sum, row) => sum + row.reduce((rowSum, cell) => rowSum + cell, 0), 0);
}

// An item's weight from its shape: one pound per filled cell.
export function getShapeWeight(shape: Shape): number {
  return getShapeCellCount(shape);
}

// Bounding-box size of a shape.
export function getShapeDims(shape: Shape): { rows: number; cols: number } {
  return { rows: shape.length, cols: shape[0].length };
}

// Trims empty border rows and columns; an all-empty shape becomes [[0]].
export function normalizeShape(shape: Shape): Shape {
  let minRow = shape.length;
  let maxRow = -1;
  let minCol = shape[0].length;
  let maxCol = -1;
  shape.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (!cell) return;
      minRow = Math.min(minRow, r);
      maxRow = Math.max(maxRow, r);
      minCol = Math.min(minCol, c);
      maxCol = Math.max(maxCol, c);
    }),
  );
  if (maxRow < 0) return [[0]];
  return shape.slice(minRow, maxRow + 1).map(row => row.slice(minCol, maxCol + 1));
}

function rotateShapeClockwise(shape: Shape): Shape {
  const rows = shape.length;
  const cols = shape[0].length;
  const rotated = Array.from({ length: cols }, () => Array<number>(rows).fill(0));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) rotated[c][rows - 1 - r] = shape[r][c];
  }
  return rotated;
}

// The base shape turned clockwise `rotation` quarter turns.
export function getRotatedShape(baseShape: Shape, rotation: number): Shape {
  let shape = baseShape;
  for (let i = 0; i < rotation; i++) shape = rotateShapeClockwise(shape);
  return shape;
}

// Grid coordinates of every filled cell, with (gridRow, gridCol) as the bounding box's top-left.
export function getShapeCells(shape: Shape, gridRow: number, gridCol: number): GridCell[] {
  const cells: GridCell[] = [];
  shape.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell) cells.push({ row: gridRow + r, col: gridCol + c });
    }),
  );
  return cells;
}

// The bottom-right-most filled cell, where a corner badge sits so it lands on the
// item and not in the hollow of a non-rectangular shape.
export function getBottomRightFilledCell(shape: Shape): GridCell {
  for (let r = shape.length - 1; r >= 0; r--) {
    for (let c = shape[r].length - 1; c >= 0; c--) {
      if (shape[r][c]) return { row: r, col: c };
    }
  }
  return { row: shape.length - 1, col: shape[0].length - 1 };
}

// An anchor cell's position after one clockwise rotation of a rows × cols shape.
export function getRotatedAnchorCW(anchorRow: number, anchorCol: number, rows: number): GridCell {
  return { row: anchorCol, col: rows - 1 - anchorRow };
}
