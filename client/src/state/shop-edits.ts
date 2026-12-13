// ─── shop-edits.ts ───
// The campaign's shops at `parties/<code>/shops`: buying (the stock is claimed by a
// transaction before any coin leaves the purse, so the loser of a race for the
// last item isn't charged), and the GM's shop and stock edits. Ported from the
// root shop.js; the rules are core/shop.ts.
import type { Cost } from '@/core/item-types.ts';
import {
  applyPayment,
  canBuyFromShop,
  claimShopStock,
  clampShopPriceModifier,
  createShopId,
  createShopNode,
  getAddStockUpdate,
  getPaymentErrorText,
  getShopAudienceUpdate,
  getShopPlayerUpdate,
  grantPurchasedItems,
  isShopGm,
  planPurchase,
  resolveShopTemplate,
  SHOP_UNLIMITED,
  type Shop,
  type ShopStockEntry,
} from '@/core/shop.ts';
import { getFirebase } from '@/firebase/firebase-app';
import { removePath, setPath, transactPath, updatePath } from '@/firebase/party-database';

import { useAppStore, type AppStore } from './app-store';
import { applyWorkingCopyEdit } from './character-edits';
import { getItemTemplates } from './game-data';

function getState(): AppStore {
  return useAppStore.getState();
}

function getShopPath(state: AppStore, shopId: string): string {
  return `parties/${state.party.code}/shops/${shopId}`;
}

function getErrorText(error: unknown): string {
  return String((error as Error)?.message ?? error);
}

// The live line, re-read: the store follows the shop node, so a sale or edit
// elsewhere is already in it.
function getCurrentEntry(
  state: AppStore,
  shopId: string,
  entryId: string,
): { shop: Shop; entry: ShopStockEntry } | null {
  const shop = state.shops[shopId];
  const entry = shop?.stock?.[entryId];
  return shop && entry ? { shop, entry: { ...entry, entryId } } : null;
}

// ─── BUYING ───

// Buys `count` of a stock line. Resolves null on success, else why it failed.
export async function buyFromShop(shopId: string, entryId: string, count: number): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  const found = getCurrentEntry(state, shopId, entryId);
  if (!firebase || !found || !canBuyFromShop(state.party)) return 'This shop isn’t open to you right now.';
  const templates = getItemTemplates(state.db);
  const { plan } = planPurchase(state, templates, found.shop, found.entry, count);
  if (plan.error) return getPaymentErrorText(plan);

  let isClaimed = false;
  try {
    const result = await transactPath(firebase.db, `${getShopPath(state, shopId)}/stock/${entryId}`, current =>
      claimShopStock(current, count),
    );
    isClaimed = result.committed;
  } catch (error) {
    return 'Could not reach the shop: ' + getErrorText(error);
  }
  if (!isClaimed) return 'Someone else bought it first — there isn’t enough left.';

  // The purse may have moved while the claim was in flight (a cloud save from
  // another device): re-plan against what is there now, falling back to the first
  // plan only if the fresh one can't be paid, since the stock is already claimed.
  applyWorkingCopyEdit(copy => {
    const copyTemplates = getItemTemplates(copy.db);
    const fresh = planPurchase(copy, copyTemplates, found.shop, found.entry, count).plan;
    const payment = fresh.error ? plan : fresh;
    const paid = applyPayment(copy, copyTemplates, payment);
    const resolved = resolveShopTemplate(copyTemplates, found.entry);
    if (!resolved) return paid;
    const db = resolved.added ? { ...copy.db, [resolved.templateId]: resolved.added } : copy.db;
    const granted = grantPurchasedItems(paid, getItemTemplates(db), resolved.templateId, count);
    return { instances: granted.instances, equipped: granted.equipped, db };
  });
  return null;
}

// ─── THE GM'S SHOPS ───

function writeShop(action: Promise<void>, failure: string): Promise<string | null> {
  return action.then(
    () => null,
    error => `${failure}: ${getErrorText(error)}`,
  );
}

function canEditShops(state: AppStore): boolean {
  return !!getFirebase() && !!state.party.code && isShopGm(state.party);
}

// Makes a hidden shop; resolves its id, or an error.
export async function createShop(
  name: string,
  description: string,
): Promise<{ id: string | null; error: string | null }> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return { id: null, error: null };
  const now = Date.now();
  const id = createShopId('shop', now);
  const error = await writeShop(
    setPath(firebase.db, getShopPath(state, id), createShopNode(id, name.trim(), description.trim(), now)),
    'Could not make the shop',
  );
  return { id: error ? null : id, error };
}

// Renames a shop or changes its description.
export function updateShopDetails(shopId: string, name: string, description: string): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    updatePath(firebase.db, getShopPath(state, shopId), { name: name.trim(), description: description.trim() }),
    'Could not save the shop',
  );
}

// Deletes a shop and its stock.
export function deleteShop(shopId: string): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(removePath(firebase.db, getShopPath(state, shopId)), 'Could not delete the shop');
}

// Hides a shop, or reveals it to everyone or to chosen players.
export function setShopAudience(shopId: string, mode: 'hidden' | 'all' | 'select'): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    updatePath(firebase.db, getShopPath(state, shopId), getShopAudienceUpdate(mode)),
    'Could not change who sees the shop',
  );
}

// Picks or drops one player from a shop's chosen audience.
export function setShopPlayer(shopId: string, playerId: string, name: string, isOn: boolean): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    updatePath(firebase.db, getShopPath(state, shopId), getShopPlayerUpdate(playerId, name, isOn)),
    'Could not change who sees the shop',
  );
}

// Sets the shop-wide price as a percent of each line's price.
export function setShopPriceModifier(shopId: string, percent: number): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    updatePath(firebase.db, getShopPath(state, shopId), { priceModifier: clampShopPriceModifier(percent) }),
    'Could not set the prices',
  );
}

// Shelves items from the catalogue; one already shelved gains a unit instead.
export function addItemsToShop(shopId: string, templateIds: readonly string[]): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  const shop = state.shops[shopId];
  if (!firebase || !shop || !canEditShops(state)) return Promise.resolve(null);
  const { updates } = getAddStockUpdate(shop, getItemTemplates(state.db), templateIds, () =>
    createShopId('e', Date.now()),
  );
  if (!Object.keys(updates).length) return Promise.resolve(null);
  return writeShop(updatePath(firebase.db, `${getShopPath(state, shopId)}/stock`, updates), 'Could not stock the shop');
}

// Sets a line's quantity (null for unlimited) and price.
export function updateStockEntry(
  shopId: string,
  entryId: string,
  qty: number | null,
  price: Cost,
): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    updatePath(firebase.db, `${getShopPath(state, shopId)}/stock/${entryId}`, {
      qty: qty === null ? SHOP_UNLIMITED : Math.max(0, Math.round(qty)),
      price,
    }),
    'Could not save the line',
  );
}

// Takes a line off the shelf.
export function removeStockEntry(shopId: string, entryId: string): Promise<string | null> {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !canEditShops(state)) return Promise.resolve(null);
  return writeShop(
    removePath(firebase.db, `${getShopPath(state, shopId)}/stock/${entryId}`),
    'Could not remove the line',
  );
}
