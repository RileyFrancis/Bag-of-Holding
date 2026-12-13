// ─── item-editor.ts ───
// The New Item form: a template read into form fields and built back, and the
// shape painter's canvas. Ported from the root modals.js item editor and
// shape-painter.js. A custom template is saved in the root's own shape.
import { GRID_COLS, isRarity } from './constants.ts';
import { COIN_DENOMS, normalizeCost } from './cost.ts';
import type { CoinDenom, ItemTemplate, Rarity, Shape } from './item-types.ts';
import { getShapeCellCount, normalizeShape } from './shapes.ts';
import { formatWeight, getItemStackSize, isStackable } from './stacking.ts';

const DEFAULT_STACK_SIZE = 10; // a newly ticked Stackable box starts here
const DEFAULT_CONTAINER_SIZE = 5; // rows and columns of a new container
const PAINTER_MARGIN = 2; // empty cells kept on every side of the shape
const PAINTER_MIN = 5; // the canvas is never smaller than this square
// The damage type picker's choices, as the root's select lists them; '' is none.
export const DAMAGE_TYPES = [
  'slashing',
  'piercing',
  'bludgeoning',
  'fire',
  'cold',
  'lightning',
  'acid',
  'poison',
  'psychic',
  'radiant',
  'necrotic',
  'thunder',
  'force',
] as const;
// The biggest an item may be either way: wider than the grid could never be placed.
export const SHAPE_MAX_CELLS = GRID_COLS;

// Every field as the form holds it: numbers as typed text until saved.
export type ItemForm = {
  name: string;
  rarity: Rarity;
  description: string;
  cost: Record<CoinDenom, string>;
  tags: string;
  image: string;
  source: string;
  damage: string;
  damageType: string;
  attunement: boolean;
  isContainer: boolean;
  containerRows: string;
  containerCols: string;
  isStackable: boolean;
  stackSize: string;
  shape: Shape;
};

// The form for a template, or a blank one for a new item. Player-made items
// default to homebrew (HB); an edit keeps whatever source it had.
export function getItemForm(template: ItemTemplate | null): ItemForm {
  const cost = normalizeCost(template?.cost);
  const isStack = isStackable(template);
  return {
    name: template?.name ?? '',
    rarity: template?.rarity ?? 'common',
    description: template?.description ?? '',
    cost: Object.fromEntries(COIN_DENOMS.map(d => [d, String(cost[d])])) as Record<CoinDenom, string>,
    tags: template?.tags?.join(', ') ?? '',
    image: template?.image ?? '',
    source: template?.source ?? 'HB',
    damage: template?.damage ?? '',
    damageType: template?.damageType ?? '',
    attunement: !!template?.attunement,
    isContainer: !!template?.container,
    containerRows: String(template?.containerRows ?? DEFAULT_CONTAINER_SIZE),
    containerCols: String(template?.containerCols ?? DEFAULT_CONTAINER_SIZE),
    isStackable: isStack,
    stackSize: String(isStack ? getItemStackSize(template) : DEFAULT_STACK_SIZE),
    shape: template ? template.shape.map(row => [...row]) : [[1]],
  };
}

// One unit's weight as the form shows it beside the stack size, or '—'.
export function getFormUnitWeightText(stackSizeText: string): string {
  const stackSize = parseInt(stackSizeText, 10);
  return stackSize >= 1 ? formatWeight(1 / stackSize) : '—';
}

// The template the form describes under `id`, or the reason it can't be saved.
export function buildItemTemplate(form: ItemForm, id: string): { template: ItemTemplate } | { error: string } {
  const name = form.name.trim();
  if (!name) return { error: 'Item name is required.' };
  const stackSize = parseInt(form.stackSize, 10);
  if (form.isStackable && !(stackSize >= 2)) return { error: 'Stack size must be a whole number of 2 or more.' };
  const toCount = (text: string, fallback: number) => parseInt(text, 10) || fallback;

  const template: ItemTemplate = {
    id,
    name,
    rarity: isRarity(form.rarity) ? form.rarity : 'common',
    description: form.description.trim(),
    cost: Object.fromEntries(COIN_DENOMS.map(d => [d, toCount(form.cost[d], 0)])) as ItemTemplate['cost'],
    tags: form.tags
      .split(',')
      .map(tag => tag.trim().toLowerCase())
      .filter(Boolean),
    image: form.image.trim(),
    source: form.source.trim() || 'HB',
    attunement: form.attunement,
    shape: form.isStackable ? [[1]] : form.shape.map(row => [...row]),
    properties: [],
    variantSpecs: [],
    variantIds: [],
  };
  // Optional fields are left out rather than written empty, as the root saves them.
  if (form.damage.trim()) template.damage = form.damage.trim();
  if (form.damageType) template.damageType = form.damageType;
  if (form.isStackable) template.stackSize = stackSize;
  if (form.isContainer) {
    template.container = true;
    template.containerRows = toCount(form.containerRows, DEFAULT_CONTAINER_SIZE);
    template.containerCols = toCount(form.containerCols, DEFAULT_CONTAINER_SIZE);
  }
  return { template };
}

// ─── THE SHAPE PAINTER ───
// Tap or drag across cells to paint; a stroke starting on a filled cell erases.
// The canvas keeps a margin of empty cells round the shape and grows as it is
// painted into; Done crops it back to the shape itself.

// The filled cells' bounding box, or null for an empty canvas.
function getCanvasBounds(canvas: Shape): { minR: number; maxR: number; minC: number; maxC: number } | null {
  let box: { minR: number; maxR: number; minC: number; maxC: number } | null = null;
  canvas.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (!cell) return;
      if (!box) box = { minR: r, maxR: r, minC: c, maxC: c };
      box.minR = Math.min(box.minR, r);
      box.maxR = Math.max(box.maxR, r);
      box.minC = Math.min(box.minC, c);
      box.maxC = Math.max(box.maxC, c);
    }),
  );
  return box;
}

// Whether filling (r, c) keeps the shape within SHAPE_MAX_CELLS each way.
export function isPainterCellAllowed(canvas: Shape, r: number, c: number): boolean {
  const box = getCanvasBounds(canvas);
  if (!box) return true;
  return (
    Math.max(box.maxC, c) - Math.min(box.minC, c) + 1 <= SHAPE_MAX_CELLS &&
    Math.max(box.maxR, r) - Math.min(box.minR, r) + 1 <= SHAPE_MAX_CELLS
  );
}

// The canvas grown to keep PAINTER_MARGIN empty cells on every side of the
// shape (none past what it may still grow into) and PAINTER_MIN square. Only
// ever grows; `top` and `left` say how far the old cells moved.
export function growPainterCanvas(canvas: Shape): { canvas: Shape; top: number; left: number } {
  const box = getCanvasBounds(canvas);
  let [top, bottom, left, right] = [0, 0, 0, 0];
  if (box) {
    const roomR = Math.min(PAINTER_MARGIN, SHAPE_MAX_CELLS - (box.maxR - box.minR + 1));
    const roomC = Math.min(PAINTER_MARGIN, SHAPE_MAX_CELLS - (box.maxC - box.minC + 1));
    top = Math.max(0, roomR - box.minR);
    bottom = Math.max(0, roomR - (canvas.length - 1 - box.maxR));
    left = Math.max(0, roomC - box.minC);
    right = Math.max(0, roomC - (canvas[0].length - 1 - box.maxC));
  }
  // Short of the minimum, split evenly so the shape stays central.
  const shortRows = Math.max(0, PAINTER_MIN - (canvas.length + top + bottom));
  const shortCols = Math.max(0, PAINTER_MIN - (canvas[0].length + left + right));
  top += Math.floor(shortRows / 2);
  bottom += Math.ceil(shortRows / 2);
  left += Math.floor(shortCols / 2);
  right += Math.ceil(shortCols / 2);
  if (!(top || bottom || left || right)) return { canvas, top: 0, left: 0 };

  const blank = (n: number) => Array<number>(n).fill(0);
  const widened = canvas.map(row => [...blank(left), ...row, ...blank(right)]);
  const width = widened[0].length;
  return {
    canvas: [
      ...Array.from({ length: top }, () => blank(width)),
      ...widened,
      ...Array.from({ length: bottom }, () => blank(width)),
    ],
    top,
    left,
  };
}

// The canvas a painter opens on: the shape with its margins.
export function createPainterCanvas(shape: Shape): Shape {
  return growPainterCanvas(normalizeShape(shape).map(row => [...row])).canvas;
}

// Paints (r, c) with `value` (1 paints, 0 erases), then grows the canvas if the
// paint reached its margin. Null when nothing changes.
export function paintPainterCell(
  canvas: Shape,
  r: number,
  c: number,
  value: 0 | 1,
): { canvas: Shape; top: number; left: number } | null {
  if (canvas[r]?.[c] === undefined || canvas[r][c] === value) return null;
  if (value && !isPainterCellAllowed(canvas, r, c)) return null;
  const painted = canvas.map(row => [...row]);
  painted[r][c] = value;
  return value ? growPainterCanvas(painted) : { canvas: painted, top: 0, left: 0 };
}

// What Done hands back: the painted cells cropped to the shape.
export function getPainterResult(canvas: Shape): { shape: Shape; weight: number; size: string } {
  const shape = normalizeShape(canvas);
  const weight = getShapeCellCount(shape);
  return { shape, weight, size: weight ? `${shape[0].length} × ${shape.length}` : '—' };
}
