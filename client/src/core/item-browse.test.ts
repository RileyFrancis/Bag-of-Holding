// ─── item-browse.test.ts ───
// The Browse list's rules must match the root app: stored folder prefs read,
// seeded and upgraded the same, every item filed in the same folder, the same sort
// order and the same filter hits on random inputs. Then the rows the list draws,
// and the item form and shape painter.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { TemplateMap } from './inventory-grid.ts';
import {
  createFolder,
  deleteFolder,
  doesFamilyPassFilter,
  FOLDER_LAYOUT_VERSION,
  getActiveBrowseFilter,
  getBrowseRows,
  getItemFolderId,
  groupItemsByFolder,
  isFamilyOpen,
  ITEM_SORTS,
  normalizeFolderPrefs,
  parseItemSortPrefs,
  restoreDefaultFolders,
  setItemFolder,
  sortItemTemplates,
  UNFILED_ID,
  type BrowseFilter,
  type FolderPrefs,
} from './item-browse.ts';
import { buildItemCatalogue } from './item-catalogue.ts';
import {
  buildItemTemplate,
  createPainterCanvas,
  getItemForm,
  getPainterResult,
  growPainterCanvas,
  paintPainterCell,
} from './item-editor.ts';
import type { Shape } from './item-types.ts';
import { LEGACY_ITEM_IDS } from './legacy-item-ids.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const catalogue = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  JSON.parse(readSharedDataFile('magic-items.json')).items,
);
const TEMPLATES: TemplateMap = Object.fromEntries(catalogue.items.map(item => [item.id, item]));
const TOP_LEVEL = catalogue.items.filter(item => !item.variantOf);
const ALL_TAGS = [...new Set(catalogue.items.flatMap(item => item.tags))];

// ─── THE ROOT APP ───

let storedFolders: string | null = null;
const root = loadRootScripts(
  [
    'constants.js',
    'shapes.js',
    'helpers.js',
    'state.js',
    'folders.js',
    'item-sort.js',
    'render-sidebar.js',
    'shape-painter.js',
  ],
  {
    localStorage: { getItem: () => storedFolders, setItem: () => {}, removeItem: () => {} },
    getCurrentTemplateId: (id: string) => LEGACY_ITEM_IDS[id] ?? id,
  },
);
const rootState = evaluateInRootScope<Record<string, unknown>>(root, 'state');
rootState.db = TEMPLATES;

// The root's loadFolders() on a stored value, from a fresh state.
function loadRootFolders(stored: unknown): FolderPrefs {
  storedFolders = stored === undefined ? null : JSON.stringify(stored);
  rootState.folders = [];
  rootState.folderAssign = {};
  rootState.folderCollapsed = {};
  evaluateInRootScope(root, 'hasSeededFolders = false');
  evaluateInRootScope(root, 'folderLayoutVersion = FOLDER_LAYOUT_VERSION');
  evaluateInRootScope(root, 'loadFolders()');
  return toPlainData({
    folders: rootState.folders,
    assign: rootState.folderAssign,
    collapsed: rootState.folderCollapsed,
    seeded: evaluateInRootScope<boolean>(root, 'hasSeededFolders'),
    layout: evaluateInRootScope<number>(root, 'folderLayoutVersion'),
  }) as FolderPrefs;
}

// ─── RANDOM INPUT ───

const FOLDER_IDS = [
  'folder_weapons',
  'folder_armor',
  'folder_currency',
  'folder_gear',
  'folder_magic',
  'folder_food',
  'folder_consumables',
  'folder_tools',
  'folder_1',
  'folder_2',
];
const V1_NAMES = [
  'Weapons',
  'Armor',
  'Currency',
  'Gear',
  'Magic Items',
  'Food & Drink',
  'Stuff',
  'Tools & Instruments',
];

// A stored folders value as some device might hold it: any layout, renamed and
// deleted defaults, overrides keyed by current and legacy ids.
function createStoredFolders(random: Random): unknown {
  if (random() < 0.08) return undefined;
  const folderCount = pickInt(random, 0, 7);
  const folders = Array.from({ length: folderCount }, () => ({
    id: pick(random, FOLDER_IDS),
    name: pick(random, V1_NAMES),
  })).filter((f, i, list) => list.findIndex(g => g.id === f.id) === i);
  const assignIds = [...Object.keys(LEGACY_ITEM_IDS).slice(0, 40), ...TOP_LEVEL.slice(0, 200).map(t => t.id)];
  const assign: Record<string, string> = {};
  for (let i = pickInt(random, 0, 6); i > 0; i--) {
    assign[pick(random, assignIds)] = random() < 0.2 ? UNFILED_ID : pick(random, FOLDER_IDS);
  }
  const collapsed: Record<string, true> = {};
  folders.forEach(f => {
    if (random() < 0.3) collapsed[f.id] = true;
  });
  const stored: Record<string, unknown> = { folders, assign, collapsed };
  if (random() < 0.6) stored.seeded = random() < 0.8;
  if (random() < 0.7) stored.layout = pickInt(random, 1, FOLDER_LAYOUT_VERSION);
  return stored;
}

function createFilter(random: Random): BrowseFilter {
  const words = ['sword', 'potion', '+1', 'of', 'ring', 'bag', 'arrow', 'zz', 'fire'];
  return {
    search: random() < 0.6 ? pick(random, words) : '',
    rarity: random() < 0.3 ? pick(random, ['common', 'uncommon', 'rare', 'legendary']) : '',
    tag: random() < 0.25 ? pick(random, ALL_TAGS) : '',
  };
}

describe('the Browse list against the root app', () => {
  it('reads, seeds and upgrades stored folders the same', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const stored = createStoredFolders(createRandom(seed));
      assert.deepStrictEqual(toPlainData(normalizeFolderPrefs(stored)), loadRootFolders(stored), `seed ${seed}`);
    }
  });

  it('files every item in the same folder', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const stored = createStoredFolders(createRandom(seed));
      const prefs = normalizeFolderPrefs(stored);
      loadRootFolders(stored);
      catalogue.items.forEach(item => {
        const rootId = evaluateInRootScope<string | null>(root, `getItemFolderId(${JSON.stringify(item.id)})`);
        assert.equal(getItemFolderId(prefs, TEMPLATES, item.id), rootId, `seed ${seed}: ${item.id}`);
      });
      const groups = groupItemsByFolder(prefs, TEMPLATES, TOP_LEVEL).map(g => [g.id, g.items.map(t => t.id)]);
      root.__items = TOP_LEVEL;
      const rootGroups = evaluateInRootScope<{ id: string; items: { id: string }[] }[]>(
        root,
        'groupItemsByFolder(__items)',
      ).map(g => [g.id, g.items.map(t => t.id)]);
      groups.forEach((group, i) => {
        const ids = group[1] as string[];
        const rootIds = rootGroups[i][1] as string[];
        const at = ids.findIndex((id, j) => id !== rootIds[j]);
        assert.equal(group[0], rootGroups[i][0], `seed ${seed}: group ${i}`);
        assert.equal(at, -1, `seed ${seed}: group ${group[0]} differs at ${at}: ${ids[at]} vs ${rootIds[at]}`);
        assert.equal(ids.length, rootIds.length, `seed ${seed}: group ${group[0]} length`);
      });
      assert.equal(groups.length, rootGroups.length, `seed ${seed}`);
    }
  });

  it('sorts the same', () => {
    const random = createRandom(7);
    ITEM_SORTS.forEach(sort =>
      [false, true].forEach(reverse => {
        const shuffled = [...catalogue.items].sort(() => random() - 0.5);
        rootState.itemSort = sort.id;
        rootState.itemSortReverse = reverse;
        root.__items = [...shuffled];
        const rootOrder = evaluateInRootScope<{ id: string }[]>(root, 'sortItems(__items)').map(t => t.id);
        const order = sortItemTemplates(shuffled, { id: sort.id, reverse }).map(t => t.id);
        assert.deepStrictEqual(order, rootOrder, `${sort.id}${reverse ? ' reversed' : ''}`);
      }),
    );
  });

  it('filters families the same', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const random = createRandom(seed);
      const input = createFilter(random);
      const filter = getActiveBrowseFilter(input);
      root.__filter = filter ? { search: filter.search, rarityF: filter.rarity, tagF: filter.tag } : null;
      evaluateInRootScope(root, 'listFilter = __filter');
      const open = new Set(TOP_LEVEL.filter(() => random() < 0.05).map(t => t.id));
      root.__open = [...open];
      evaluateInRootScope(root, '(expandedVariantIds.clear(), __open.forEach(id => expandedVariantIds.add(id)))');
      TOP_LEVEL.forEach(t => {
        const where = `seed ${seed}: ${t.id}`;
        root.__t = t;
        assert.equal(
          doesFamilyPassFilter(t, TEMPLATES, filter),
          evaluateInRootScope(root, '_doesFamilyPassFilter(__t)'),
          where,
        );
        assert.equal(isFamilyOpen(t, TEMPLATES, filter, open), evaluateInRootScope(root, '_isFamilyOpen(__t)'), where);
      });
    }
  });

  it('grows the shape painter’s canvas the same', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const rows = pickInt(random, 1, 17);
      const cols = pickInt(random, 1, 17);
      const density = random();
      const canvas: Shape = Array.from({ length: rows }, () =>
        Array.from({ length: cols }, () => (random() < density ? 1 : 0)),
      );
      root.__painter = { canvas: canvas.map(r => [...r]), x: 0, y: 0 };
      evaluateInRootScope(root, 'shapePainter = __painter');
      evaluateInRootScope(root, '_growShapeCanvas()');
      const rootPainter = evaluateInRootScope<{ canvas: Shape; x: number; y: number }>(root, 'shapePainter');
      const grown = growPainterCanvas(canvas);
      assert.deepStrictEqual(grown.canvas, toPlainData(rootPainter.canvas), `seed ${seed}`);
      assert.equal(rootPainter.x + grown.left * 30, 0, `seed ${seed}`);
      assert.equal(rootPainter.y + grown.top * 30, 0, `seed ${seed}`);
    }
  });
});

// ─── THE ROWS ───

describe('the Browse rows', () => {
  const prefs = normalizeFolderPrefs(undefined);
  const noFilter: BrowseFilter = { search: '', rarity: '', tag: '' };
  const sort = parseItemSortPrefs(null);

  it('lists no variant at top level and folds families shut', () => {
    const rows = getBrowseRows(TEMPLATES, noFilter, sort, prefs, new Set());
    const items = rows.flatMap(row => (row.kind === 'item' ? [row] : []));
    assert.ok(items.every(row => !row.template.variantOf && row.depth === 0));
    assert.equal(items.length, TOP_LEVEL.length);
  });

  it('opens a family under its card: a header’s members, or the base first', () => {
    const header = TOP_LEVEL.find(t => t.abstract && t.variantIds.length);
    assert.ok(header);
    const rows = getBrowseRows(TEMPLATES, noFilter, sort, prefs, new Set([header.id]));
    const at = rows.findIndex(row => row.kind === 'item' && row.template.id === header.id);
    const first = rows[at + 1];
    assert.ok(first.kind === 'item' && first.template.variantOf === header.id && first.depth === 1);

    // A base item that is itself placeable leads its own open family.
    const base = { ...header, id: 'custom_base', abstract: false, variantIds: ['custom_variant'] };
    const variant = { ...header, id: 'custom_variant', abstract: false, variantIds: [], variantOf: base.id };
    const templates = { [base.id]: base, [variant.id]: variant };
    const baseRows = getBrowseRows(templates, noFilter, sort, { ...prefs, folders: [] }, new Set([base.id]));
    assert.deepEqual(
      baseRows.map(row => (row.kind === 'item' ? [row.template.id, row.depth, row.hasVariants] : null)),
      [
        ['custom_base', 0, true],
        ['custom_base', 1, false],
        ['custom_variant', 1, false],
      ],
    );
  });

  it('opens folders a search reaches, locked open, and hides the empty ones', () => {
    const collapsed = { ...prefs, collapsed: { folder_weapons: true } as Record<string, true> };
    const rows = getBrowseRows(TEMPLATES, { ...noFilter, search: 'longsword' }, sort, collapsed, new Set());
    const folders = rows.flatMap(row => (row.kind === 'folder' ? [row] : []));
    assert.ok(folders.length > 0);
    assert.ok(folders.every(f => f.isExpanded && f.isLocked && f.count > 0));
  });

  it('keeps empty folders as places to file into when nothing is filtered', () => {
    const made = createFolder(prefs, 'Loot');
    const rows = getBrowseRows(TEMPLATES, noFilter, sort, made.prefs, new Set());
    assert.ok(rows.some(row => row.kind === 'folder' && row.id === made.id && row.count === 0));
  });

  it('files, deletes and restores', () => {
    const made = createFolder(prefs, 'Loot');
    const dagger = TOP_LEVEL.find(t => t.name === 'Dagger');
    assert.ok(dagger && made.id);
    const filed = setItemFolder(made.prefs, dagger.id, made.id);
    assert.equal(getItemFolderId(filed, TEMPLATES, dagger.id), made.id);
    assert.equal(getItemFolderId(deleteFolder(filed, made.id), TEMPLATES, dagger.id), 'folder_weapons');
    assert.equal(getItemFolderId(setItemFolder(filed, dagger.id, UNFILED_ID), TEMPLATES, dagger.id), null);
    assert.deepEqual(restoreDefaultFolders(filed).assign, {});
  });

  it('reads the root’s stored sort, JSON or a bare id', () => {
    assert.deepEqual(parseItemSortPrefs('{"id":"weight","reverse":true}'), { id: 'weight', reverse: true });
    assert.deepEqual(parseItemSortPrefs('name'), { id: 'name', reverse: false });
    assert.deepEqual(parseItemSortPrefs('bogus'), { id: 'rarity', reverse: false });
    assert.deepEqual(parseItemSortPrefs('{oops'), { id: 'rarity', reverse: false });
  });
});

// ─── THE ITEM FORM ───

describe('the item form', () => {
  it('builds a custom item in the root’s shape', () => {
    const form = { ...getItemForm(null), name: '  Lucky Coin ', tags: 'Trinket, , Luck', damageType: 'force' };
    form.cost.gp = '3';
    const built = buildItemTemplate(form, 'custom_1');
    assert.ok('template' in built);
    assert.equal(built.template.name, 'Lucky Coin');
    assert.deepEqual(built.template.tags, ['trinket', 'luck']);
    assert.deepEqual(built.template.cost, { cp: 0, sp: 0, ep: 0, gp: 3, pp: 0 });
    assert.equal(built.template.source, 'HB');
    assert.equal(built.template.damageType, 'force');
    assert.ok(!('stackSize' in built.template) && !('container' in built.template));
  });

  it('refuses a nameless item and a stack under 2', () => {
    assert.deepEqual(buildItemTemplate(getItemForm(null), 'x'), { error: 'Item name is required.' });
    const form = { ...getItemForm(null), name: 'Pebble', isStackable: true, stackSize: '1' };
    assert.ok('error' in buildItemTemplate(form, 'x'));
  });

  it('round-trips a container and a stack', () => {
    const bag = catalogue.items.find(t => t.container);
    assert.ok(bag);
    const built = buildItemTemplate(getItemForm(bag), bag.id);
    assert.ok('template' in built);
    assert.equal(built.template.containerRows, bag.containerRows);
    const pebbles = { ...getItemForm(null), name: 'Pebbles', isStackable: true, stackSize: '20', shape: [[1, 1]] };
    const stack = buildItemTemplate(pebbles, 'p');
    assert.ok('template' in stack);
    assert.deepEqual(stack.template.shape, [[1]]);
    assert.equal(stack.template.stackSize, 20);
  });

  it('paints, erases and crops in the shape painter', () => {
    let canvas = createPainterCanvas([[1]]);
    assert.equal(canvas.length, 5);
    const painted = paintPainterCell(canvas, 2, 3, 1);
    assert.ok(painted);
    canvas = painted.canvas;
    assert.deepEqual(getPainterResult(canvas).shape, [[1, 1]]);
    assert.equal(paintPainterCell(canvas, 2, 2 + painted.left, 1), null);
    const erased = paintPainterCell(canvas, 2 + painted.top, 2 + painted.left, 0);
    assert.ok(erased);
    assert.deepEqual(getPainterResult(erased.canvas), { shape: [[1]], weight: 1, size: '1 × 1' });
  });
});
