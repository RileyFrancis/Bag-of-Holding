// ─── stacking.ts ───
// `stackSize` is units per cell; each unit weighs 1 / stackSize lb. Absent or 1
// means it doesn't stack. Always read stacking through these helpers: they also
// translate the `stackable` + `weightEach` pair in old saves and party data.
import type { ItemTemplate } from './item-types.ts';

type StackFields = Pick<ItemTemplate, 'stackSize' | 'stackable' | 'weightEach'>;

// Units of this template that fit in one cell; 1 for an item that doesn't stack.
export function getItemStackSize(template: StackFields | null | undefined): number {
  if (template?.stackSize) return template.stackSize;
  if (template?.stackable && template.weightEach) return Math.round(1 / template.weightEach);
  return 1;
}

// Whether more than one unit of this template fits in a cell.
export function isStackable(template: StackFields | null | undefined): boolean {
  return getItemStackSize(template) > 1;
}

// Weight in lb of one unit of this template.
export function getItemUnitWeight(template: StackFields | null | undefined): number {
  return 1 / getItemStackSize(template);
}

// A weight in lb as text, without float noise (1/3 → "0.333").
export function formatWeight(pounds: number): string {
  return String(Math.round(pounds * 1000) / 1000);
}
