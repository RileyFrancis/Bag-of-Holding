// ─── item-catalogue.test.ts ───
// The port must build exactly the item list the root app builds from the same files.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDeepStrictEqual } from 'node:util';

import { RARITY_ORDER } from './constants.ts';
import { buildItemCatalogue, getItemSlug, parseCsvRow, parseShapeText, parseItemsCsv } from './item-catalogue.ts';
import type { ItemTemplate } from './item-types.ts';
import { LEGACY_ITEM_IDS } from './legacy-item-ids.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const csvText = readSharedDataFile('items.csv');
const magicRecords = JSON.parse(readSharedDataFile('magic-items.json')).items;

// The fields of two templates that differ, one line each, values cut short.
function describeTemplateDifference(portItem: object | undefined, rootItem: object | undefined): string {
  const portFields: Record<string, unknown> = { ...portItem };
  const rootFields: Record<string, unknown> = { ...rootItem };
  const keys = new Set([...Object.keys(portFields), ...Object.keys(rootFields)]);
  const clip = (value: unknown) => String(JSON.stringify(value)).slice(0, 120);
  return [...keys]
    .filter(key => !isDeepStrictEqual(portFields[key], rootFields[key]))
    .map(key => `  ${key}: port ${clip(portFields[key])} / root ${clip(rootFields[key])}`)
    .join('\n');
}

type RootItemBuild = {
  DEFAULT_ITEMS: ItemTemplate[];
  DEFAULT_ITEM_IDS: Set<string>;
  LEGACY_ITEM_IDS: Record<string, string>;
};

function buildRootItems(): RootItemBuild {
  const context = loadRootScripts(['items.js'], { RARITY_ORDER: [...RARITY_ORDER] });
  context.loadDefaultItems();
  return evaluateInRootScope(context, '{ DEFAULT_ITEMS, DEFAULT_ITEM_IDS, LEGACY_ITEM_IDS }');
}

describe('item catalogue parity with the root app', () => {
  const root = buildRootItems();
  const port = buildItemCatalogue(csvText, magicRecords);

  it('builds the same number of templates', () => {
    assert.ok(root.DEFAULT_ITEMS.length > 1000, 'root build loaded the data files');
    assert.equal(port.items.length, root.DEFAULT_ITEMS.length);
  });

  // Item by item, failing on the first difference: a diff of two thousand-item
  // lists is enough to exhaust memory.
  it('builds identical templates in the same order', () => {
    const portItems = toPlainData(port.items);
    const rootItems = toPlainData(root.DEFAULT_ITEMS);
    const firstMismatch = portItems.findIndex((item, i) => !isDeepStrictEqual(item, rootItems[i]));
    if (firstMismatch === -1) return;
    assert.fail(
      `template ${firstMismatch} differs (port ${portItems[firstMismatch]?.id}, root ${rootItems[firstMismatch]?.id}):\n` +
        describeTemplateDifference(portItems[firstMismatch], rootItems[firstMismatch]),
    );
  });

  it('marks the same ids as built-in', () => {
    const missing = [...root.DEFAULT_ITEM_IDS].filter(id => !port.ids.has(id));
    const extra = [...port.ids].filter(id => !root.DEFAULT_ITEM_IDS.has(id));
    assert.deepEqual({ missing: missing.slice(0, 10), extra: extra.slice(0, 10) }, { missing: [], extra: [] });
  });

  it('keeps the frozen legacy id table identical', () => {
    assert.deepEqual({ ...LEGACY_ITEM_IDS }, toPlainData(root.LEGACY_ITEM_IDS));
  });

  it('reports no data warnings for the shipped files', () => {
    assert.deepEqual(port.warnings, []);
  });
});

describe('legacy ids', () => {
  it('all resolve to a built-in item', () => {
    const { ids } = buildItemCatalogue(csvText, magicRecords);
    const unresolved = Object.entries(LEGACY_ITEM_IDS).filter(([, currentId]) => !ids.has(currentId));
    assert.deepEqual(unresolved.slice(0, 10), []);
  });
});

describe('parseCsvRow', () => {
  it('splits plain fields', () => assert.deepEqual(parseCsvRow('a,b,c'), ['a', 'b', 'c']));
  it('keeps commas inside quotes', () => assert.deepEqual(parseCsvRow('"a,b",c'), ['a,b', 'c']));
  it('reads doubled quotes as one', () => assert.deepEqual(parseCsvRow('"say ""hi""",x'), ['say "hi"', 'x']));
  it('keeps a trailing empty field', () => assert.deepEqual(parseCsvRow('a,'), ['a', '']));
});

describe('getItemSlug', () => {
  it('drops apostrophes and joins words', () =>
    assert.equal(getItemSlug("Nolzur's Marvelous Pigments"), 'nolzurs-marvelous-pigments'));
  it('trims leading and trailing separators', () => assert.equal(getItemSlug('  +1 Shield! '), '1-shield'));
});

describe('parseShapeText', () => {
  it('reads blank as one cell', () => assert.deepEqual(parseShapeText(''), [[1]]));
  it('pads short rows to the widest', () =>
    assert.deepEqual(parseShapeText('111|11'), [
      [1, 1, 1],
      [1, 1, 0],
    ]));
});

describe('parseItemsCsv variants', () => {
  const csv = ['name,rarity,cost,variants', 'Sword,common,10gp,"+1 (uncommon, 500gp); +2 (rare); +3"'].join('\n');
  const [base, plusOne, plusTwo, plusThree] = parseItemsCsv(csv);

  it('materializes one template per variant', () =>
    assert.deepEqual(base.variantIds, ['swordv0', 'swordv1', 'swordv2']));
  it('takes rarity and cost from the spec', () => {
    assert.equal(plusOne.rarity, 'uncommon');
    assert.equal(plusOne.cost.gp, 500);
  });
  it('inherits what the spec leaves out', () => {
    assert.equal(plusTwo.cost.gp, 10);
    assert.equal(plusThree.rarity, 'common');
  });
});
