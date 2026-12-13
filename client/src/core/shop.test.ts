// ─── shop.test.ts ───
// Shops against the root shop.js: who sees which shop, shelf prices under a markup,
// payment plans (small coins first, a coin broken for change) and the purse they
// leave, resolving a bought template, and adding stock. Random purses and shops,
// seeded, through both sides.
/// <reference types="node" />
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { createSoloPartyView, type PartyView } from './app-state.ts';
import type { TemplateMap } from './inventory-grid.ts';
import { addStackableUnits, getCoinCounts, getCoinTemplateIds, type Inventory } from './inventory.ts';
import { buildItemCatalogue, type MagicItemRecord } from './item-catalogue.ts';
import type { ItemInstance } from './item-types.ts';
import {
  applyPayment,
  claimShopStock,
  getAddStockUpdate,
  getPaymentErrorText,
  getShopAddCandidates,
  getShopAudienceLabel,
  getShopEntryPrice,
  getShopEntryPriceCp,
  getPriceModifierLabel,
  getStockLabel,
  getVisibleShops,
  grantPurchasedItems,
  planPayment,
  readShops,
  resolveShopTemplate,
  SHOP_UNLIMITED,
} from './shop.ts';
import { createRandom, pick, pickInt, type Random } from './test-support/random.ts';
import { evaluateInRootScope, loadRootScripts, readSharedDataFile, toPlainData } from './test-support/root-app.ts';

const CATALOGUE = buildItemCatalogue(
  readSharedDataFile('items.csv'),
  (JSON.parse(readSharedDataFile('magic-items.json')) as { items: MagicItemRecord[] }).items,
);
const TEMPLATES: TemplateMap = Object.fromEntries(CATALOGUE.items.map(item => [item.id, item]));
const COIN_IDS = getCoinTemplateIds(TEMPLATES);
const PLAIN_ITEMS = CATALOGUE.items.filter(item => !item.abstract);

const noop = () => {};
const root = loadRootScripts(
  ['constants.js', 'shapes.js', 'helpers.js', 'state.js', 'grid.js', 'items.js', 'shop.js'],
  {
    renderAllItems: noop,
    updateWeightDisplay: noop,
    scheduleSaveAndSync: noop,
    renderItemList: noop,
    syncLeftPanel: noop,
  },
);
evaluateInRootScope(root, '(loadDefaultItems(), DEFAULT_ITEMS.forEach(t => { state.db[t.id] = t; }))');

function runRoot<T>(expression: string, ...args: unknown[]): T {
  root.__args = args;
  return evaluateInRootScope<T>(root, expression);
}

// ─── RANDOM INPUTS ───

function createRandomPurse(random: Random): Inventory {
  let inventory: Inventory = { instances: {}, equipped: {} };
  (['cp', 'sp', 'ep', 'gp', 'pp'] as const).forEach(denom => {
    const id = COIN_IDS[denom];
    if (id && random() < 0.7)
      inventory = addStackableUnits(inventory, TEMPLATES, id, pickInt(random, 1, 140)) ?? inventory;
  });
  return inventory;
}

function createRandomCost(random: Random): Record<string, number> {
  return Object.fromEntries(
    (['cp', 'sp', 'ep', 'gp', 'pp'] as const).map(denom => [denom, random() < 0.35 ? pickInt(random, 0, 30) : 0]),
  );
}

function createRandomShop(random: Random, id: string): Record<string, unknown> {
  const stock: Record<string, unknown> = {};
  for (let i = 0; i < pickInt(random, 0, 4); i++) {
    const item = pick(random, PLAIN_ITEMS);
    stock[`e_${i}`] = {
      templateId: item.id,
      template: random() < 0.95 ? JSON.stringify(item) : '{bad',
      qty: pick(random, [SHOP_UNLIMITED, 0, 1, 3]),
      order: pickInt(random, 0, 5),
      ...(random() < 0.5 ? { price: createRandomCost(random) } : {}),
    };
  }
  return {
    id,
    name: `Shop ${id}`,
    description: '',
    revealed: random() < 0.7,
    audience: pick(random, ['all', 'select']),
    order: pickInt(random, 0, 9),
    ...(random() < 0.6 ? { priceModifier: pick(random, [0, 50, 100, 110, 133, 1000, -5]) } : {}),
    players: random() < 0.5 ? { uid_me: true, p_old: true } : { uid_other: true },
    playerNames: { p_old: pick(random, ['Ada', 'Bo']) },
    stock,
  };
}

function createRandomParty(random: Random): PartyView {
  return {
    ...createSoloPartyView(),
    active: random() < 0.9,
    role: pick(random, ['gm', 'player'] as const),
    playerId: 'uid_me',
    playerName: pick(random, ['Ada', 'Cy']),
    viewingPlayerId: random() < 0.3 ? 'uid_other' : null,
  };
}

function setRootInventory(inventory: Inventory): void {
  runRoot(
    '(state.instances = JSON.parse(__args[0]), state.equipped = {}, syncNextId())',
    JSON.stringify(inventory.instances),
  );
}

// ─── TESTS ───

describe('shop parity with the root app', () => {
  it('shows the same shops, prices and labels for 400 random tables', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const random = createRandom(seed);
      const node = Object.fromEntries(['s1', 's2', 's3'].map(id => [id, createRandomShop(random, id)]));
      const party = createRandomParty(random);
      runRoot('(state.party = __args[0], state.shops = __args[1])', party, node);
      const shops = readShops(node);

      const visible = getVisibleShops(party, shops).map(shop => shop.id);
      assert.deepEqual(visible, toPlainData(runRoot('_getVisibleShops().map(s => s.id)')), `visible, seed ${seed}`);

      Object.values(shops).forEach(shop => {
        const rootShop = node[shop.id];
        assert.equal(getShopAudienceLabel(shop), runRoot('_getShopAudienceLabel(__args[0])', rootShop));
        assert.equal(getPriceModifierLabel(shop), runRoot('_getPriceModifierLabel(__args[0])', rootShop));
        Object.entries(shop.stock).forEach(([entryId, entry]) => {
          const line = { ...entry, entryId };
          const rootLine = { ...(rootShop.stock as Record<string, object>)[entryId], entryId };
          const label = `seed ${seed} ${shop.id}/${entryId}`;
          assert.equal(
            getShopEntryPriceCp(shop, line),
            runRoot('_getShopEntryPriceCp(__args[0], __args[1])', rootShop, rootLine),
            label,
          );
          assert.deepEqual(
            getShopEntryPrice(shop, line),
            toPlainData(runRoot('_getShopEntryPrice(__args[0], __args[1])', rootShop, rootLine)),
            label,
          );
          assert.equal(getStockLabel(line), runRoot('_getStockLabel(__args[0])', rootLine), label);
        });
      });
    }
  });

  it('plans and pays 600 random purchases as the root does', () => {
    for (let seed = 1; seed <= 600; seed++) {
      const random = createRandom(seed);
      const inventory = createRandomPurse(random);
      setRootInventory(inventory);
      const priceCp = random() < 0.2 ? pickInt(random, 0, 20) : pickInt(random, 0, 300000);

      const plan = planPayment(getCoinCounts(inventory.instances, TEMPLATES), priceCp, COIN_IDS);
      const rootPlan = toPlainData(runRoot<Record<string, unknown>>('_planPayment(__args[0])', priceCp));
      if (plan.error) {
        assert.deepEqual(toPlainData(plan), rootPlan, `plan, seed ${seed}`);
        assert.ok(getPaymentErrorText(plan));
        continue;
      }
      assert.deepEqual(
        toPlainData({ spend: plan.spend, change: plan.change, after: plan.after }),
        rootPlan,
        `seed ${seed}`,
      );

      const paid = applyPayment(inventory, TEMPLATES, plan);
      runRoot('_applyPayment(__args[0])', rootPlan);
      const rootInstances = runRoot<Record<string, ItemInstance>>('state.instances');
      assert.deepEqual(
        getCoinCounts(paid.instances, TEMPLATES),
        getCoinCounts(toPlainData(rootInstances), TEMPLATES),
        `purse after, seed ${seed}`,
      );
      assert.deepEqual(getCoinCounts(paid.instances, TEMPLATES), plan.after, `plan kept, seed ${seed}`);
    }
  });

  it('resolves a bought item to the same template', () => {
    const random = createRandom(5);
    for (let i = 0; i < 300; i++) {
      const item = pick(random, CATALOGUE.items);
      const snapshot = random() < 0.2 ? { ...item, name: 'Renamed ' + item.name } : item;
      const entry = { templateId: random() < 0.8 ? item.id : 'gone_id', template: JSON.stringify(snapshot) };
      const port = resolveShopTemplate(TEMPLATES, entry, () => 'NEW');
      const rootId = runRoot<string>(
        '(() => { const id = _resolveShopTemplate(__args[0]); return id.startsWith("custom_") ? "NEW" : id; })()',
        entry,
      );
      assert.equal(port?.templateId, rootId, item.id);
      assert.equal(!!port?.added, rootId === 'NEW');
    }
  });

  it('adds stock as the root does', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const node = createRandomShop(random, 's1');
      const shop = readShops({ s1: node }).s1;
      const ids = [...new Set(Array.from({ length: pickInt(random, 0, 4) }, () => pick(random, PLAIN_ITEMS).id))];
      Object.values(shop.stock).forEach(line => random() < 0.5 && ids.push(line.templateId));
      const unique = [...new Set(ids)];
      let n = 0;
      const port = getAddStockUpdate(shop, TEMPLATES, unique, () => `new_${n++}`);

      runRoot('(state.party = { active: true, code: "X" }, state.shops = { s1: __args[0] })', node);
      root.__written = null;
      runRoot(`firebaseDb = { ref: () => ({ update: u => { __written = u; } }) }`);
      let m = 0;
      runRoot('(Date.now = () => 0, __k = 0, Math.random = () => (++__k * 0.0137) % 1)');
      const added = runRoot<number>('addItemsToShop("s1", __args[0])', unique);
      const rootUpdates = toPlainData((root.__written ?? {}) as Record<string, unknown>);
      // Fresh entry ids are random on the root side; name them in order.
      const renamed = Object.fromEntries(
        Object.entries(rootUpdates).map(([key, value]) => [
          key.startsWith('e_') && !shop.stock[key.split('/')[0]] ? `new_${m++}` : key,
          value,
        ]),
      );
      assert.equal(port.added, added, `seed ${seed}`);
      assert.deepEqual(toPlainData(port.updates), renamed, `seed ${seed}`);
    }
  });
});

describe('the stock claim and the goods', () => {
  it('claims stock only while enough is left', () => {
    assert.equal(claimShopStock(null, 1), undefined);
    assert.deepEqual(claimShopStock({ qty: 3, order: 1 }, 2), { qty: 1, order: 1 });
    assert.equal(claimShopStock({ qty: 1 }, 2), undefined);
    const bottomless = { qty: SHOP_UNLIMITED };
    assert.equal(claimShopStock(bottomless, 50), bottomless);
  });

  it('hands over stackables as stacks and others one instance each', () => {
    const coin = COIN_IDS.gp as string;
    const sword = PLAIN_ITEMS.find(item => item.name === 'Longsword') ?? PLAIN_ITEMS[0];
    const start: Inventory = { instances: {}, equipped: {} };
    const withCoins = grantPurchasedItems(start, TEMPLATES, coin, 30);
    assert.equal(getCoinCounts(withCoins.instances, TEMPLATES).gp, 30);
    const withSwords = grantPurchasedItems(withCoins, TEMPLATES, sword.id, 2);
    const swords = Object.values(withSwords.instances).filter(inst => inst.templateId === sword.id);
    assert.equal(swords.length, 2);
    assert.ok(swords.every(inst => inst.row === null && inst.stackCount === 1));
    assert.equal(new Set(Object.keys(withSwords.instances)).size, Object.keys(withSwords.instances).length);
  });

  it('never offers a family header for stock', () => {
    const header = CATALOGUE.items.find(item => item.abstract);
    assert.ok(header);
    assert.ok(getShopAddCandidates(TEMPLATES, '').every(item => !item.abstract));
    assert.ok(!getShopAddCandidates(TEMPLATES, header.name).some(item => item.id === header.id));
  });
});
