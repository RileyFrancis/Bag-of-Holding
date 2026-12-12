// ─── item-catalogue.ts ───
// Builds the default item database from data/items.csv and data/magic-items.json,
// ported from ../src/js/items.js. Pure: callers pass the file contents in.
//
// items.csv columns: name, rarity, description, cost, tags (pipe-separated),
// damage, damageType, attunement, stackSize, image, shape ("11|01"), container,
// containerRows, containerCols, properties (semicolon-separated), mastery,
// source, variants ("+1 (uncommon, 500gp); +2 (rare); +3").
//
// A default item's id is the slug of its name, so renaming a row changes its id:
// add the old one to LEGACY_ITEM_IDS when you do.
import { isRarity } from './constants.ts';
import { addGpToCost, parseCostText } from './cost.ts';
import type { Cost, ItemTemplate, Rarity, Shape, VariantSpec } from './item-types.ts';

// The DMG's price by rarity, in gp; a consumable is half. Artifacts have no price.
const MAGIC_ITEM_PRICE_GP: Partial<Record<Rarity, number>> = {
  common: 100,
  uncommon: 400,
  rare: 4000,
  very_rare: 40000,
  legendary: 200000,
};

// One tier or type of a magic item (+1/+2/+3, a dragon colour).
export type MagicItemVariant = {
  id: string;
  label: string;
  rarity?: Rarity;
  cost?: string;
  attunement?: boolean;
  note?: string;
};

// Which items.csv bases an overlay applies to: listed ids, or every base whose
// tags hold all the words of one `any` clause, minus `except`.
export type MagicItemAppliesTo = {
  bases?: string[];
  any?: string[][];
  except?: string[];
};

// One record of data/magic-items.json.
export type MagicItemRecord = {
  id: string;
  name: string;
  type: string;
  rarity: Rarity;
  description: string;
  source?: string;
  tags?: string[];
  attunement?: boolean;
  attunementNote?: string;
  consumable?: boolean;
  cost?: string;
  appliesTo?: MagicItemAppliesTo;
  nameFormat?: string;
  variants?: MagicItemVariant[];
  shape?: string;
  stackSize?: number;
  damage?: string;
  damageType?: string;
  properties?: string[];
  container?: boolean;
  containerRows?: number;
  containerCols?: number;
};

export type ItemCatalogue = {
  items: ItemTemplate[];
  // Membership test for built-in items: too many templates to search with find().
  ids: Set<string>;
  // Problems in the data files, such as a duplicate id or an overlay matching nothing.
  warnings: string[];
};

// ─── CSV ROWS ───

// Splits one CSV line into its fields, honouring quotes and doubled "".
export function parseCsvRow(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (i === line.length) {
      fields.push('');
      break;
    }
    if (line[i] === '"') {
      let value = '';
      i++;
      while (i < line.length) {
        if (line[i] === '"' && line[i + 1] === '"') {
          value += '"';
          i += 2;
        } else if (line[i] === '"') {
          i++;
          break;
        } else {
          value += line[i++];
        }
      }
      fields.push(value);
      if (line[i] === ',') i++;
    } else {
      const end = line.indexOf(',', i);
      if (end === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, end));
      i = end + 1;
    }
  }
  return fields;
}

// "Nolzur's Marvelous Pigments" → "nolzurs-marvelous-pigments". The one rule for
// every built-in id; tools/validate-items.py applies the same one.
export function getItemSlug(name: string): string {
  return String(name)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Parses a shape column ("11|01"); blank is a single cell.
export function parseShapeText(text: string | undefined | null): Shape {
  if (!text || !text.trim()) return [[1]];
  const rows: Shape = text
    .trim()
    .split('|')
    .map(row => row.split('').map(cell => (parseInt(cell, 10) ? 1 : 0)));
  // Rotation reads the width off the first row, so pad short rows to the widest.
  const width = Math.max(...rows.map(row => row.length));
  return rows.map(row => row.concat(Array<number>(width - row.length).fill(0)));
}

// A row can't hold a real newline (the file is split on them), so descriptions
// write a literal "\n" for each line break.
function unescapeDescription(text: string): string {
  return text.replace(/\\n/g, '\n');
}

function parseStackSize(text: string, legacyStackable: string, legacyWeightEach: string): number | undefined {
  if (text && text.trim()) return parseInt(text, 10);
  // Older CSVs carry stackable + weightEach instead of a stackSize column.
  if (legacyStackable === 'true' && legacyWeightEach) return Math.round(1 / parseFloat(legacyWeightEach));
  return undefined;
}

// "+1 (uncommon, 500gp)" → { label: '+1', rarity: 'uncommon', cost: '500gp' }.
// Either half of the parens, or both, may be absent; the base row fills the gap.
function parseVariantSpec(spec: string): VariantSpec | null {
  const match = spec.trim().match(/^(.+?)(?:\s*\(([^)]*)\))?$/);
  if (!match || !match[1].trim()) return null;
  const parsed: VariantSpec = { label: match[1].trim() };
  if (match[2]) {
    match[2]
      .split(',')
      .map(token => token.trim())
      .filter(Boolean)
      .forEach(token => {
        const normalized = token.toLowerCase().replace(/\s+/g, '_');
        if (isRarity(normalized)) parsed.rarity = normalized;
        else parsed.cost = token;
      });
  }
  return parsed;
}

function parseVariantSpecs(text: string): VariantSpec[] {
  if (!text || !text.trim()) return [];
  return text
    .split(';')
    .map(parseVariantSpec)
    .filter((spec): spec is VariantSpec => spec !== null);
}

function parseCsvItem(headers: string[], line: string): ItemTemplate {
  const values = parseCsvRow(line);
  const column = (name: string) => values[headers.indexOf(name)] ?? '';
  const rarity = column('rarity');
  return {
    id: getItemSlug(column('name')),
    name: column('name'),
    rarity: (rarity || 'common') as Rarity,
    description: unescapeDescription(column('description')),
    cost: parseCostText(column('cost')),
    tags: column('tags') ? column('tags').split('|') : [],
    damage: column('damage') || undefined,
    damageType: column('damageType') || undefined,
    attunement: column('attunement') === 'true',
    stackSize: parseStackSize(column('stackSize'), column('stackable'), column('weightEach')),
    image: column('image') || '',
    shape: parseShapeText(column('shape')),
    container: column('container') === 'true',
    containerRows: column('containerRows') ? parseInt(column('containerRows'), 10) : undefined,
    containerCols: column('containerCols') ? parseInt(column('containerCols'), 10) : undefined,
    properties: column('properties')
      ? column('properties')
          .split(';')
          .map(property => property.trim())
          .filter(Boolean)
      : [],
    mastery: column('mastery') || undefined,
    source: column('source') || undefined,
    variantSpecs: parseVariantSpecs(column('variants')),
    variantIds: [],
  };
}

// Appends a full template for each base item's variant specs (inheriting all but
// name, rarity and cost), so a variant needs no special-casing anywhere else.
function materializeCsvVariants(list: ItemTemplate[]): void {
  const bases = [...list]; // a variant never has variants of its own
  bases.forEach(base => {
    base.variantIds = base.variantSpecs.map((spec, i) => {
      const variant: ItemTemplate = {
        ...base,
        id: `${base.id}v${i}`,
        name: `${base.name} ${spec.label}`,
        rarity: spec.rarity || base.rarity,
        cost: spec.cost ? parseCostText(spec.cost) : base.cost,
        variantSpecs: [],
        variantIds: [],
        variantOf: base.id,
        variantLabel: spec.label,
      };
      list.push(variant);
      return variant.id;
    });
  });
}

// Parses items.csv text into templates, variants included.
export function parseItemsCsv(csvText: string): ItemTemplate[] {
  const lines = csvText
    .split('\n')
    .map(line => line.trim())
    .filter(line => line);
  if (lines.length < 2) return [];
  const headers = parseCsvRow(lines[0]);
  const items = lines
    .slice(1)
    .map(line => parseCsvItem(headers, line))
    .filter(item => item.name);
  materializeCsvVariants(items);
  return items;
}

// ─── MAGIC ITEMS ───
// A record that is "any X weapon/armor" carries `appliesTo` and is an overlay:
// crossed with every matching items.csv base, each result inheriting the base's
// shape, damage, properties and stacking. `variants` are tiers or types, one
// item each. What lands in the list is a tree, drawn by the Browse fold:
//
//   overlay, many bases        head ─ one item per base           (Flame Tongue)
//   overlay, many bases, tiers head ─ one sub-head per tier ─ bases (Weapon +1/+2/+3)
//   overlay, one base, tiers   head ─ one item per tier           (Shield +1/+2/+3)
//   standalone, tiers          head ─ one item per tier           (Potion of Giant Strength)
//   overlay, one base / plain  just the item                      (Blackrazor, Bag of Holding)
//
// Heads and sub-heads are `abstract`. Ids are `<id>`, `<id>~<variant>`,
// `<id>@<base>` and `<id>~<variant>@<base>`, all from slugs, so adding an item
// never moves an existing one.

function getMagicItemPriceGp(rarity: Rarity, isConsumable: boolean): number {
  const gp = MAGIC_ITEM_PRICE_GP[rarity] ?? 0;
  return isConsumable ? gp / 2 : gp;
}

function getTagWordSet(tags: string[] | undefined): Set<string> {
  const words = new Set<string>();
  (tags ?? []).forEach(tag =>
    String(tag)
      .toLowerCase()
      .split(/\s+/)
      .forEach(word => words.add(word)),
  );
  return words;
}

function doesMagicItemApplyTo(base: ItemTemplate, applies: MagicItemAppliesTo): boolean {
  if ((applies.except ?? []).includes(base.id)) return false;
  if ((applies.bases ?? []).includes(base.id)) return true;
  const words = getTagWordSet(base.tags);
  return (applies.any ?? []).some(clause => clause.every(word => words.has(word)));
}

function fillMagicItemName(format: string, baseName: string | undefined, variantLabel: string | undefined): string {
  let name = format;
  if (baseName != null) name = name.replace(/\{base\}/g, baseName);
  if (variantLabel != null) name = name.replace(/\{variant\}/g, variantLabel);
  return name;
}

// Not isStackable(): a template built here only ever has stackSize.
function isStackableTemplate(template: ItemTemplate): boolean {
  return (template.stackSize ?? 1) > 1;
}

// Shared bookkeeping while magic items are appended to the list.
type MagicBuild = {
  list: ItemTemplate[];
  takenIds: Set<string>;
  leavesOf: Map<string, ItemTemplate[]>; // head id → the placeable items under it
  warnings: string[];
};

function addMagicTemplate(build: MagicBuild, template: ItemTemplate): ItemTemplate | null {
  if (build.takenIds.has(template.id)) {
    build.warnings.push(`magic-items.json: duplicate id ${template.id}`);
    return null;
  }
  build.takenIds.add(template.id);
  build.list.push(template);
  return template;
}

// One finished, placeable item: the record (with a variant) on a base, or alone.
function addMagicLeaf(
  build: MagicBuild,
  record: MagicItemRecord,
  id: string,
  variant: MagicItemVariant | null,
  base: ItemTemplate | null,
  parentId: string | undefined,
): ItemTemplate | null {
  const rarity = variant?.rarity ?? record.rarity;
  const isConsumable = !!record.consumable || (!!base && isStackableTemplate(base));
  // Magic ammunition: ten pieces are worth one consumable of the rarity.
  const priceGp =
    base && isStackableTemplate(base)
      ? getMagicItemPriceGp(rarity, true) / 10
      : getMagicItemPriceGp(rarity, isConsumable);
  const ownCost: Cost | null = record.cost || variant?.cost ? parseCostText(variant?.cost ?? record.cost) : null;
  const template: ItemTemplate = {
    ...(base ?? ({} as ItemTemplate)),
    id,
    name: fillMagicItemName(record.nameFormat ?? record.name, base?.name, variant?.label),
    rarity,
    description: variant?.note ? `${record.description}\n\n${variant.note}` : record.description,
    cost: ownCost ?? addGpToCost(base?.cost ?? parseCostText(''), priceGp),
    tags: [...new Set([...(base?.tags ?? []), ...(record.tags ?? [])])],
    attunement: variant?.attunement ?? !!record.attunement,
    attunementNote: record.attunementNote,
    source: record.source,
    consumable: isConsumable,
    magicOf: record.id,
    variantSpecs: [],
    variantIds: [],
    variantOf: parentId,
  };
  if (!base) {
    template.shape = parseShapeText(record.shape);
    template.stackSize = record.stackSize;
    template.damage = record.damage;
    template.damageType = record.damageType;
    template.properties = record.properties ?? [];
    template.container = !!record.container;
    template.containerRows = record.containerRows;
    template.containerCols = record.containerCols;
    template.image = '';
  }
  return addMagicTemplate(build, template);
}

// A fold header. Its shape becomes its first item's, so the card has a picture.
function addMagicHead(
  build: MagicBuild,
  record: MagicItemRecord,
  id: string,
  name: string,
  parentId: string | undefined,
  rarity: Rarity = record.rarity,
): ItemTemplate | null {
  const overlayTags = record.appliesTo ? [record.type.toLowerCase()] : [];
  return addMagicTemplate(build, {
    id,
    name,
    rarity,
    description: record.description,
    cost: parseCostText(''),
    tags: [...new Set([...(record.tags ?? []), ...overlayTags])],
    attunement: !!record.attunement,
    attunementNote: record.attunementNote,
    source: record.source,
    shape: [[1]],
    properties: [],
    image: '',
    consumable: !!record.consumable,
    abstract: true,
    magicOf: record.id,
    variantSpecs: [],
    variantIds: [],
    variantOf: parentId,
  });
}

function fillMagicHead(build: MagicBuild, head: ItemTemplate | null, children: (ItemTemplate | null)[]): void {
  if (!head) return;
  const rows = children.filter((child): child is ItemTemplate => child !== null);
  head.variantIds = rows.map(child => child.id);
  if (rows.length) head.shape = rows[0].shape;
  const leaves = rows.flatMap(child => build.leavesOf.get(child.id) ?? [child]);
  build.leavesOf.set(head.id, leaves);
  head.familySize = leaves.length;
  head.rarityVaries = new Set(leaves.map(leaf => leaf.rarity)).size > 1;
}

function addMagicRecord(build: MagicBuild, record: MagicItemRecord, bases: ItemTemplate[]): void {
  const applies = record.appliesTo;
  const matched = applies ? bases.filter(base => doesMagicItemApplyTo(base, applies)) : [];
  if (applies && !matched.length) {
    build.warnings.push(`magic-items.json: ${record.id} matches no base item`);
    return;
  }
  const variants = record.variants ?? [];

  // No tiers: one item, or a head over one item per base.
  if (!variants.length) {
    if (matched.length > 1) {
      const head = addMagicHead(build, record, record.id, record.name, undefined);
      const leaves = matched.map(base => addMagicLeaf(build, record, `${record.id}@${base.id}`, null, base, record.id));
      fillMagicHead(build, head, leaves);
    } else {
      addMagicLeaf(build, record, record.id, null, matched[0] ?? null, undefined);
    }
    return;
  }

  // Tiers: a head over each tier, and a sub-head per tier when there are many bases.
  const head = addMagicHead(build, record, record.id, record.name, undefined);
  const tierRows = variants.map(variant => {
    const variantId = `${record.id}~${variant.id}`;
    if (matched.length <= 1) return addMagicLeaf(build, record, variantId, variant, matched[0] ?? null, record.id);
    const subHead = addMagicHead(
      build,
      record,
      variantId,
      `${record.name} (${variant.label})`,
      record.id,
      variant.rarity ?? record.rarity,
    );
    const leaves = matched.map(base =>
      addMagicLeaf(build, record, `${variantId}@${base.id}`, variant, base, variantId),
    );
    fillMagicHead(build, subHead, leaves);
    return subHead;
  });
  fillMagicHead(build, head, tierRows);
}

// Appends every magic item's templates to `list`. The bases are the list's
// non-variant items on entry; a magic item never applies to another one.
export function materializeMagicItems(list: ItemTemplate[], records: MagicItemRecord[]): string[] {
  const build: MagicBuild = {
    list,
    takenIds: new Set(list.map(template => template.id)),
    leavesOf: new Map(),
    warnings: [],
  };
  const bases = list.filter(template => !template.variantOf);
  records.forEach(record => addMagicRecord(build, record, bases));
  return build.warnings;
}

// The whole default database: items.csv rows, their variants, then magic items.
export function buildItemCatalogue(csvText: string, magicRecords: MagicItemRecord[]): ItemCatalogue {
  const items = parseItemsCsv(csvText);
  const warnings = materializeMagicItems(items, magicRecords);
  return { items, ids: new Set(items.map(item => item.id)), warnings };
}
