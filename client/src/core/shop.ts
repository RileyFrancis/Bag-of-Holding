// ─── shop.ts ───
// GM-built shops the party buys from, ported from the root shop.js. A shop belongs
// to the table: `parties/<code>/shops` is read through, never saved. Stock is
// claimed by a transaction (`claimShopStock`) before any coin leaves the purse, so
// the loser of a race for the last item isn't charged. Who may see a shop is
// pacing, not security.
import type { PartyView } from './app-state.ts';
import { formatCost, normalizeCost } from './cost.ts';
import { createCustomTemplateId, type TemplateMap } from './inventory-grid.ts';
import {
  addStackableUnits,
  getCoinCounts,
  getCoinTemplateIds,
  getNextInstanceId,
  removeStackableUnits,
  type CoinCounts,
  type Inventory,
} from './inventory.ts';
import type { CoinDenom, Cost, ItemTemplate } from './item-types.ts';
import { isStackable } from './stacking.ts';
import { asRecord } from './untyped.ts';

export const SHOP_UNLIMITED = -1; // qty for bottomless stock: RTDB drops nulls, so it can't be one
export const SHOP_ADD_LIMIT = 200; // rows in the add picker; search narrows the catalogue
export const SHOP_PRICE_MODIFIER_MAX = 1000; // percent
export const SHOP_BUY_MAX = 99; // units in one purchase of unlimited stock
export const PRICE_DENOMS: readonly CoinDenom[] = ['pp', 'gp', 'ep', 'sp', 'cp'];
const COIN_VALUE: Record<CoinDenom, number> = { cp: 1, sp: 10, ep: 50, gp: 100, pp: 1000 }; // worth in cp
const COIN_ASC: readonly CoinDenom[] = ['cp', 'sp', 'ep', 'gp', 'pp'];
// Change comes back in the coins people use: nobody wants five electrum.
const CHANGE_DENOMS: readonly CoinDenom[] = ['pp', 'gp', 'sp', 'cp'];

export type ShopAudience = 'all' | 'select';

// One stock line. The template is a JSON snapshot, so a later edit to the GM's
// catalogue can't change a listing, and RTDB can't drop its empty fields.
export type ShopStockEntry = {
  entryId: string;
  templateId: string;
  template: string;
  qty: number;
  order: number;
  price?: unknown;
};

export type Shop = {
  id: string;
  name: string;
  description: string;
  revealed: boolean;
  audience: ShopAudience;
  order: number;
  priceModifier?: number;
  players: Record<string, boolean>;
  playerNames: Record<string, string>;
  stock: Record<string, Omit<ShopStockEntry, 'entryId'>>;
};

// ─── READING ───

// The shops node as shops; entries without an id are skipped.
export function readShops(node: unknown): Record<string, Shop> {
  const shops: Record<string, Shop> = {};
  Object.entries(asRecord(node)).forEach(([key, raw]) => {
    const fields = asRecord(raw);
    if (!fields.id) return;
    shops[key] = {
      id: String(fields.id),
      name: String(fields.name ?? ''),
      description: String(fields.description ?? ''),
      revealed: !!fields.revealed,
      audience: fields.audience === 'all' ? 'all' : 'select',
      order: Number(fields.order) || 0,
      priceModifier: typeof fields.priceModifier === 'number' ? fields.priceModifier : undefined,
      players: asRecord(fields.players) as Record<string, boolean>,
      playerNames: asRecord(fields.playerNames) as Record<string, string>,
      stock: asRecord(fields.stock) as Shop['stock'],
    };
  });
  return shops;
}

// Whether this seat runs the shops.
export function isShopGm(party: PartyView): boolean {
  return party.active && party.role === 'gm';
}

// You buy for the character you play, never while looking at somebody else's.
export function canBuyFromShop(party: PartyView): boolean {
  return party.active && party.role === 'player' && party.viewingPlayerId === null;
}

// Whether a shop is shown to this seat. A legacy reveal keyed by an old per-session
// id still matches by name.
export function isShopVisibleTo(party: PartyView, shop: Shop): boolean {
  if (isShopGm(party)) return true;
  if (!shop.revealed) return false;
  if (shop.audience === 'all') return true;
  const chosen = shop.players ?? {};
  if (party.playerId && chosen[party.playerId]) return true;
  const names = shop.playerNames ?? {};
  return Object.keys(chosen).some(id => chosen[id] && names[id] && names[id] === party.playerName);
}

// The shops this seat sees, in the GM's order.
export function getVisibleShops(party: PartyView, shops: Record<string, Shop>): Shop[] {
  return Object.values(shops)
    .filter(shop => shop && shop.id && isShopVisibleTo(party, shop))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

// A shop's stock lines in order.
export function getShopStockEntries(shop: Shop): ShopStockEntry[] {
  return Object.entries(shop.stock ?? {})
    .map(([entryId, entry]) => ({ ...entry, entryId }))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

// The item a stock line sells, from its snapshot; null if the snapshot won't parse.
export function getShopEntryTemplate(entry: Pick<ShopStockEntry, 'template'>): ItemTemplate | null {
  try {
    return JSON.parse(entry.template) as ItemTemplate;
  } catch {
    return null;
  }
}

// ─── PRICES ───
// Each line has a base price (what the GM typed, else the item's cost) and a shelf
// price, the base times the shop's markup. Scaling is in copper and never rounds a
// real cost down to nothing.

// The price the GM set for a line, before the shop's markup.
export function getShopEntryBasePrice(entry: Pick<ShopStockEntry, 'price' | 'template'>): Cost {
  return normalizeCost(entry.price ?? getShopEntryTemplate(entry)?.cost);
}

// The shop's markup as whole percent; 100 is the price as written.
export function getShopPriceModifier(shop: Pick<Shop, 'priceModifier'> | null | undefined): number {
  const percent = shop?.priceModifier;
  return Number.isFinite(percent) && (percent as number) >= 0 ? (percent as number) : 100;
}

// A cost's worth in copper.
export function convertCostToCp(cost: unknown): number {
  const coins = normalizeCost(cost);
  return COIN_ASC.reduce((sum, denom) => sum + (coins[denom] || 0) * COIN_VALUE[denom], 0);
}

// Copper as the fewest everyday coins (no electrum).
export function convertCpToCoins(cp: number): Cost {
  const coins: Cost = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
  let left = cp;
  CHANGE_DENOMS.forEach(denom => {
    coins[denom] = Math.floor(left / COIN_VALUE[denom]);
    left -= coins[denom] * COIN_VALUE[denom];
  });
  return coins;
}

// One unit's shelf price in copper.
export function getShopEntryPriceCp(
  shop: Pick<Shop, 'priceModifier'> | null | undefined,
  entry: Pick<ShopStockEntry, 'price' | 'template'>,
): number {
  const base = convertCostToCp(getShopEntryBasePrice(entry));
  if (!base) return 0;
  return Math.max(1, Math.round((base * getShopPriceModifier(shop)) / 100));
}

// One unit's shelf price in coins.
export function getShopEntryPrice(
  shop: Pick<Shop, 'priceModifier'> | null | undefined,
  entry: Pick<ShopStockEntry, 'price' | 'template'>,
): Cost {
  return convertCpToCoins(getShopEntryPriceCp(shop, entry));
}

// "+10%" / "−25%", or null when the shop charges what the list says.
export function getPriceModifierLabel(shop: Pick<Shop, 'priceModifier'> | null | undefined): string | null {
  const percent = getShopPriceModifier(shop);
  if (percent === 100) return null;
  const delta = percent - 100;
  return `${delta > 0 ? '+' : '−'}${Math.abs(delta)}%`;
}

// A typed markup made whole and kept in range; a non-number is 100.
export function clampShopPriceModifier(percent: number): number {
  return Math.max(0, Math.min(SHOP_PRICE_MODIFIER_MAX, Number.isFinite(percent) ? Math.round(percent) : 100));
}

// "unlimited", "sold out" or "3 left".
export function getStockLabel(entry: Pick<ShopStockEntry, 'qty'>): string {
  if (entry.qty === SHOP_UNLIMITED) return 'unlimited';
  const qty = entry.qty ?? 0;
  return qty <= 0 ? 'sold out' : `${qty} left`;
}

// Whether a line has none left.
export function isSoldOut(entry: Pick<ShopStockEntry, 'qty'>): boolean {
  return entry.qty !== SHOP_UNLIMITED && (entry.qty ?? 0) <= 0;
}

// Who a shop shows to, for the GM's list.
export function getShopAudienceLabel(shop: Shop): string {
  if (!shop.revealed) return 'Hidden';
  if (shop.audience === 'all') return 'Everyone';
  const count = Object.values(shop.players ?? {}).filter(Boolean).length;
  return count ? `${count} player${count === 1 ? '' : 's'}` : 'Nobody yet';
}

// The most of a line one purchase can take.
export function getBuyLimit(entry: Pick<ShopStockEntry, 'qty'>): number {
  return entry.qty === SHOP_UNLIMITED ? SHOP_BUY_MAX : Math.max(1, entry.qty ?? 1);
}

// ─── PAYING ───

export type PaymentPlan =
  | { error: null; spend: CoinCounts; change: Cost; after: CoinCounts }
  | { error: 'short'; short: number }
  | { error: 'nochange'; denom: CoinDenom };

function getPurseTotalCp(counts: CoinCounts): number {
  return COIN_ASC.reduce((sum, denom) => sum + counts[denom] * COIN_VALUE[denom], 0);
}

// What paying `priceCp` does to the purse. Small coins go first; when what is left
// is smaller than any coin still held, one is broken and the change comes back.
// `coinIds` says which coins exist to hand change back in.
export function planPayment(
  purse: CoinCounts,
  priceCp: number,
  coinIds: Record<CoinDenom, string | null>,
): PaymentPlan {
  const total = getPurseTotalCp(purse);
  if (total < priceCp) return { error: 'short', short: priceCp - total };

  const spend: CoinCounts = { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
  let left = priceCp;
  COIN_ASC.forEach(denom => {
    const count = Math.min(purse[denom], Math.floor(left / COIN_VALUE[denom]));
    spend[denom] = count;
    left -= count * COIN_VALUE[denom];
  });

  let change: Cost = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
  if (left > 0) {
    const toBreak = COIN_ASC.find(denom => purse[denom] - spend[denom] > 0 && COIN_VALUE[denom] > left);
    if (!toBreak) return { error: 'short', short: left };
    spend[toBreak] += 1;
    change = convertCpToCoins(COIN_VALUE[toBreak] - left);
  }

  // Change needs a coin to come back in; rather than swallow the difference, refuse.
  const missing = CHANGE_DENOMS.find(denom => change[denom] > 0 && !coinIds[denom]);
  if (missing) return { error: 'nochange', denom: missing };

  const after = { ...purse };
  COIN_ASC.forEach(denom => {
    after[denom] = purse[denom] - spend[denom] + (change[denom] ?? 0);
  });
  return { error: null, spend, change, after };
}

// The plan for buying `count` of a line from what the inventory holds.
export function planPurchase(
  inventory: Inventory,
  templates: TemplateMap,
  shop: Shop,
  entry: ShopStockEntry,
  count: number,
): { priceCp: number; plan: PaymentPlan } {
  const priceCp = getShopEntryPriceCp(shop, entry) * count;
  const plan = planPayment(getCoinCounts(inventory.instances, templates), priceCp, getCoinTemplateIds(templates));
  return { priceCp, plan };
}

// Why a purchase can't go ahead, in words.
export function getPaymentErrorText(plan: PaymentPlan): string {
  if (plan.error === 'short') {
    return `Not enough coin — you are ${formatCost(convertCpToCoins(plan.short))} short.`;
  }
  if (plan.error === 'nochange') {
    return (
      `Your purse cannot make exact change for this, and the item list has no ` +
      `${plan.denom.toUpperCase()} coin to give it in.`
    );
  }
  return '';
}

// The purse after a planned payment: coins spent smallest stacks first, change added.
export function applyPayment(
  inventory: Inventory,
  templates: TemplateMap,
  plan: Extract<PaymentPlan, { error: null }>,
): Inventory {
  const coinIds = getCoinTemplateIds(templates);
  let next = inventory;
  COIN_ASC.forEach(denom => {
    const id = coinIds[denom];
    if (plan.spend[denom] > 0 && id) next = removeStackableUnits(next, id, plan.spend[denom]) ?? next;
  });
  CHANGE_DENOMS.forEach(denom => {
    const id = coinIds[denom];
    if (plan.change[denom] > 0 && id) next = addStackableUnits(next, templates, id, plan.change[denom]) ?? next;
  });
  return next;
}

// ─── THE STOCK CLAIM ───

// The transaction body that claims `count` from a stock line: the new line, or
// undefined to abort (pulled from the shelf, or too few left).
export function claimShopStock(current: unknown, count: number): unknown {
  if (!current) return undefined;
  const fields = asRecord(current);
  if (fields.qty === SHOP_UNLIMITED) return current;
  const qty = Number(fields.qty ?? 0);
  if (qty < count) return undefined;
  return { ...fields, qty: qty - count };
}

// ─── RECEIVING THE GOODS ───

// The template a purchase becomes: the same id when it's still that item, else one
// with the same name, else the snapshot registered as a new custom item. Returns
// the id and any template to add to the working copy's `db`.
export function resolveShopTemplate(
  templates: TemplateMap,
  entry: Pick<ShopStockEntry, 'templateId' | 'template'>,
  createId: () => string = createCustomTemplateId,
): { templateId: string; added: ItemTemplate | null } | null {
  const snapshot = getShopEntryTemplate(entry);
  if (!snapshot) return null;
  const sameId = templates[entry.templateId];
  if (sameId && sameId.name === snapshot.name) return { templateId: sameId.id, added: null };
  const byName = Object.values(templates).find(t => t.name === snapshot.name && !t.abstract);
  if (byName) return { templateId: byName.id, added: null };
  const id = createId();
  return { templateId: id, added: { ...snapshot, id } };
}

// The inventory with `count` of a template added: stackables top up stacks, others
// arrive unplaced, one instance each.
export function grantPurchasedItems(
  inventory: Inventory,
  templates: TemplateMap,
  templateId: string,
  count: number,
): Inventory {
  const template = templates[templateId];
  if (!template) return inventory;
  if (isStackable(template)) return addStackableUnits(inventory, templates, templateId, count) ?? inventory;
  const instances = { ...inventory.instances };
  for (let i = 0; i < count; i++) {
    const id = getNextInstanceId(instances);
    instances[id] = { id, templateId, rotation: 0, row: null, col: null, stackCount: 1, containerId: null };
  }
  return { ...inventory, instances };
}

// ─── GM EDITS ───

// A new shop's node, hidden until revealed.
export function createShopNode(id: string, name: string, description: string, now: number): Record<string, unknown> {
  return { id, name, description, revealed: false, audience: 'all', order: now };
}

// A new shop or stock line's id.
export function createShopId(prefix: 'shop' | 'e', now: number, random: () => number = Math.random): string {
  return prefix + '_' + now.toString(36) + '_' + random().toString(36).slice(2, 6);
}

// The `update()` that changes who sees a shop.
export function getShopAudienceUpdate(mode: 'hidden' | 'all' | 'select'): Record<string, unknown> {
  if (mode === 'hidden') return { revealed: false };
  return { revealed: true, audience: mode === 'all' ? 'all' : 'select' };
}

// The `update()` that picks or drops one player from a chosen audience.
export function getShopPlayerUpdate(playerId: string, name: string, isOn: boolean): Record<string, unknown> {
  return {
    [`players/${playerId}`]: isOn ? true : null,
    [`playerNames/${playerId}`]: isOn ? name : null,
  };
}

// The `stock` update that adds templates to a shop: an item already shelved gains
// one rather than a second line. Returns the update and how many were taken.
export function getAddStockUpdate(
  shop: Shop,
  templates: TemplateMap,
  templateIds: readonly string[],
  createEntryId: () => string,
): { updates: Record<string, unknown>; added: number } {
  const existing = getShopStockEntries(shop);
  const updates: Record<string, unknown> = {};
  let order = existing.length;
  let added = 0;
  templateIds.forEach(templateId => {
    const template = templates[templateId];
    if (!template) return;
    added++;
    const already = existing.find(entry => entry.templateId === templateId);
    if (already) {
      if (already.qty === SHOP_UNLIMITED) return;
      const key = `${already.entryId}/qty`;
      updates[key] = ((updates[key] as number | undefined) ?? already.qty ?? 0) + 1;
      return;
    }
    updates[createEntryId()] = { templateId, template: JSON.stringify(template), qty: 1, order: order++ };
  });
  return { updates, added };
}

// The templates the add picker lists: by name, filtered by search, never a family header.
export function getShopAddCandidates(templates: TemplateMap, search: string): ItemTemplate[] {
  const query = search.trim().toLowerCase();
  return Object.values(templates)
    .filter(t => !t.abstract && (!query || t.name.toLowerCase().includes(query)))
    .sort((a, b) => a.name.localeCompare(b.name));
}
