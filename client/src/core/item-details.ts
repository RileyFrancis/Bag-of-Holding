// ─── item-details.ts ───
// What an item's card and rows say about it: weight, cost, stack, damage and the
// "Label: text" abilities some tools carry. Ported from the root render-sidebar.js
// details card and its Browse card subtitle.
import { RARITY_LABELS } from './constants.ts';
import { formatCost, hasCost } from './cost.ts';
import type { ItemInstance, ItemTemplate } from './item-types.ts';
import { getRotatedShape, getShapeWeight } from './shapes.ts';
import { formatWeight, getItemStackSize, getItemUnitWeight, isStackable } from './stacking.ts';

export type ItemDetailRow = { label: string; value: string };

// Whether an item is spoiled food (a `spoiled` tag), drawn in the rot tint.
export function isSpoiledItem(template: ItemTemplate | undefined): boolean {
  return (template?.tags ?? []).some(tag => String(tag).trim().toLowerCase() === 'spoiled');
}

// A rarity's label, or "Rarity varies" for a family whose members differ.
export function getItemRarityText(template: ItemTemplate): string {
  if (template.rarityVaries) return 'Rarity varies';
  return RARITY_LABELS[template.rarity] ?? '';
}

// A Browse card's second line: rarity, then weight (a family header counts its options).
export function getBrowseSubtitle(template: ItemTemplate): string {
  let weight: string;
  if (template.abstract) {
    const n = template.familySize ?? 0;
    weight = `${n} option${n === 1 ? '' : 's'}`;
  } else if (isStackable(template)) {
    weight = `${formatWeight(getItemUnitWeight(template))} lb ea · stack ×${getItemStackSize(template)}`;
  } else {
    weight = `${getShapeWeight(template.shape)} lb`;
  }
  return `${getItemRarityText(template)} · ${weight}`;
}

// The weight line: a stack's units, or the shape's cells as it lies.
export function getItemWeightText(template: ItemTemplate, instance?: ItemInstance | null): string {
  if (isStackable(template)) {
    if (!instance) return `${formatWeight(getItemUnitWeight(template))} lb each`;
    const count = instance.stackCount ?? 1;
    return `${formatWeight(getItemUnitWeight(template) * count)} lb (×${count})`;
  }
  const shape = instance ? getRotatedShape(template.shape, instance.rotation ?? 0) : template.shape;
  return `${getShapeWeight(shape)} lb`;
}

// The details card's facts, in order; a row is left out when it has nothing to say.
export function getItemDetailRows(
  template: ItemTemplate,
  instance: ItemInstance | null,
  grantLabel: string,
): ItemDetailRow[] {
  const rows: ItemDetailRow[] = [
    { label: 'Weight', value: getItemWeightText(template, instance) },
    { label: 'Cost', value: hasCost(template.cost) ? formatCost(template.cost) : 'Priceless' },
  ];
  if (isStackable(template)) {
    const size = getItemStackSize(template);
    rows.push({ label: 'Stack', value: instance ? `${instance.stackCount ?? 1} / ${size}` : `×${size} max` });
  }
  if (grantLabel) rows.push({ label: 'Granted by', value: grantLabel });
  if (template.damage) {
    rows.push({ label: 'Damage', value: `${template.damage}${template.damageType ? ' ' + template.damageType : ''}` });
  }
  if (template.source) rows.push({ label: 'Source', value: template.source });
  return rows;
}

// "Requires Attunement by a Wizard", or '' when it needs none.
export function getAttunementText(template: ItemTemplate): string {
  if (!template.attunement) return '';
  return `Requires Attunement${template.attunementNote ? ' ' + template.attunementNote : ''}`;
}

// The "Label: text" properties (Ability, Utilize, Craft on artisan's tools); a bare
// flag like "Finesse" has no colon and is not one.
export function getItemAbilities(template: ItemTemplate): ItemDetailRow[] {
  return (template.properties ?? [])
    .filter(p => p.includes(':'))
    .map(p => {
      const at = p.indexOf(':');
      return { label: p.slice(0, at).trim(), value: p.slice(at + 1).trim() };
    });
}
