// ─── shop-view.tsx ───
// The campaign's shops: the list, one shop's shelf, buying for a player, and the
// GM's tools (make, reveal, price and stock a shop). Ported from the root
// shop.js. The rules are core/shop.ts; the writes are state/shop-edits.ts.
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { formatCost } from '@/core/cost.ts';
import type { Cost } from '@/core/item-types.ts';
import { getMemberSheetName } from '@/core/party.ts';
import {
  canBuyFromShop,
  convertCostToCp,
  convertCpToCoins,
  getBuyLimit,
  getPaymentErrorText,
  getPriceModifierLabel,
  getShopAddCandidates,
  getShopAudienceLabel,
  getShopEntryBasePrice,
  getShopEntryPrice,
  getShopEntryTemplate,
  getShopPriceModifier,
  getShopStockEntries,
  getStockLabel,
  getVisibleShops,
  isShopGm,
  isSoldOut,
  planPurchase,
  PRICE_DENOMS,
  SHOP_ADD_LIMIT,
  SHOP_UNLIMITED,
  type Shop,
  type ShopStockEntry,
} from '@/core/shop.ts';
import { useAppStore } from '@/state/app-store';
import { getItemTemplates } from '@/state/game-data';
import {
  addItemsToShop,
  buyFromShop,
  createShop,
  deleteShop,
  removeStockEntry,
  setShopAudience,
  setShopPlayer,
  setShopPriceModifier,
  updateShopDetails,
  updateStockEntry,
} from '@/state/shop-edits';
import { usePalette } from '@/theme/palette';
import { confirmAction, showNotice } from '@/ui/confirm';

import { FormField, FormMessage } from './form-controls';
import { CheckRow, ChoiceChip, ModalCard, SheetNote, SheetSection, SmallButton, Stepper } from './sheet-controls';

type ShopCard =
  | { kind: 'details'; shopId: string | null }
  | { kind: 'buy'; shopId: string; entryId: string }
  | { kind: 'entry'; shopId: string; entryId: string }
  | { kind: 'add'; shopId: string };

// Shows a write's failure, if it failed.
function reportFailure(error: string | null): void {
  if (error) showNotice(error);
}

// The shops tab: the list, or the shop opened from it.
export function ShopsView() {
  const party = useAppStore(state => state.party);
  const shops = useAppStore(state => state.shops);
  const [openId, setOpenId] = useState<string | null>(null);
  const [card, setCard] = useState<ShopCard | null>(null);
  const visible = getVisibleShops(party, shops);
  const open = visible.find(shop => shop.id === openId) ?? null;
  const close = () => setCard(null);

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <View style={styles.page}>
        {open ? (
          <ShopShelf shop={open} onBack={() => setOpenId(null)} onCard={setCard} />
        ) : (
          <ShopList
            shops={visible}
            isGm={isShopGm(party)}
            onOpen={setOpenId}
            onNew={() => setCard({ kind: 'details', shopId: null })}
          />
        )}
      </View>
      {card?.kind === 'details' ? (
        <ShopDetailsCard shop={card.shopId ? shops[card.shopId] : null} onClose={close} onCreated={setOpenId} />
      ) : null}
      {card?.kind === 'buy' ? <BuyCard shopId={card.shopId} entryId={card.entryId} onClose={close} /> : null}
      {card?.kind === 'entry' ? <StockEntryCard shopId={card.shopId} entryId={card.entryId} onClose={close} /> : null}
      {card?.kind === 'add' ? <AddStockCard shopId={card.shopId} onClose={close} /> : null}
    </ScrollView>
  );
}

type ShopListProps = { shops: Shop[]; isGm: boolean; onOpen: (id: string) => void; onNew: () => void };

function ShopList({ shops, isGm, onOpen, onNew }: ShopListProps) {
  const palette = usePalette();
  return (
    <SheetSection
      title="Shops"
      action={isGm ? <SmallButton label="+ New shop" isPrimary onPress={onNew} /> : undefined}
    >
      {shops.length ? null : (
        <SheetNote
          text={
            isGm
              ? 'No shops yet. Make one, stock it, then reveal it to the party.'
              : 'No shops are open to you right now.'
          }
        />
      )}
      {shops.map(shop => (
        <Pressable
          key={shop.id}
          accessibilityRole="button"
          onPress={() => onOpen(shop.id)}
          style={({ pressed }) => [
            styles.row,
            { borderColor: palette.border, backgroundColor: palette.surface },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.rowText}>
            <Text style={[styles.rowTitle, { color: palette.text }]}>{shop.name}</Text>
            {shop.description ? (
              <Text style={{ color: palette.textDim }} numberOfLines={2}>
                {shop.description}
              </Text>
            ) : null}
          </View>
          <Text style={{ color: palette.textDim, fontSize: 12 }}>
            {isGm ? getShopAudienceLabel(shop) : `${getShopStockEntries(shop).length} items`}
          </Text>
        </Pressable>
      ))}
    </SheetSection>
  );
}

// ─── ONE SHOP ───

type ShopShelfProps = { shop: Shop; onBack: () => void; onCard: (card: ShopCard) => void };

function ShopShelf({ shop, onBack, onCard }: ShopShelfProps) {
  const palette = usePalette();
  const party = useAppStore(state => state.party);
  const isGm = isShopGm(party);
  const canBuy = canBuyFromShop(party);
  const entries = getShopStockEntries(shop);
  const modifierLabel = getPriceModifierLabel(shop);

  const remove = async () => {
    if (await confirmAction(`Delete “${shop.name}”? Its stock goes with it.`, 'Delete')) {
      onBack();
      reportFailure(await deleteShop(shop.id));
    }
  };

  return (
    <>
      <View style={styles.shelfHead}>
        <SmallButton label="‹ Shops" onPress={onBack} />
        {isGm ? (
          <>
            <SmallButton label="Edit" onPress={() => onCard({ kind: 'details', shopId: shop.id })} />
            <SmallButton label="Delete" onPress={() => void remove()} />
          </>
        ) : null}
      </View>
      <Text style={[styles.shopName, { color: palette.accent }]} accessibilityRole="header">
        {shop.name}
      </Text>
      {shop.description ? <Text style={{ color: palette.text }}>{shop.description}</Text> : null}
      {modifierLabel ? <SheetNote text={modifierLabel} /> : null}
      {isGm ? <ShopGmControls shop={shop} /> : null}
      {!isGm && !canBuy ? <SheetNote text="Return to your own character to buy." /> : null}

      <SheetSection
        title="For sale"
        action={
          isGm ? (
            <SmallButton label="+ Add items" onPress={() => onCard({ kind: 'add', shopId: shop.id })} />
          ) : undefined
        }
      >
        {entries.length ? null : <SheetNote text="Nothing on the shelves." />}
        {entries.map(entry => (
          <StockRow
            key={entry.entryId}
            shop={shop}
            entry={entry}
            isDisabled={!isGm && (!canBuy || isSoldOut(entry))}
            onPress={() => onCard({ kind: isGm ? 'entry' : 'buy', shopId: shop.id, entryId: entry.entryId })}
          />
        ))}
      </SheetSection>
    </>
  );
}

type StockRowProps = { shop: Shop; entry: ShopStockEntry; isDisabled: boolean; onPress: () => void };

function StockRow({ shop, entry, isDisabled, onPress }: StockRowProps) {
  const palette = usePalette();
  const template = getShopEntryTemplate(entry);
  const name = template?.name ?? 'Unknown item';
  const price = formatCost(getShopEntryPrice(shop, entry)) || 'Free';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${price}, ${getStockLabel(entry)}`}
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderColor: palette.border, backgroundColor: palette.surface },
        (pressed || isDisabled) && styles.pressed,
      ]}
    >
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: palette.text }]}>{name}</Text>
        <Text style={{ color: palette.textDim, fontSize: 12 }}>{getStockLabel(entry)}</Text>
      </View>
      <Text style={[styles.price, { color: palette.text }]}>{price}</Text>
    </Pressable>
  );
}

// Who sees the shop, and its prices.
function ShopGmControls({ shop }: { shop: Shop }) {
  const players = useAppStore(state => state.party.players);
  const mode = !shop.revealed ? 'hidden' : shop.audience === 'all' ? 'all' : 'select';
  const modifier = getShopPriceModifier(shop);
  return (
    <SheetSection title="Shown to">
      <View style={styles.chips}>
        <ChoiceChip
          label="Hidden"
          isSelected={mode === 'hidden'}
          onPress={() => void setShopAudience(shop.id, 'hidden').then(reportFailure)}
        />
        <ChoiceChip
          label="Everyone"
          isSelected={mode === 'all'}
          onPress={() => void setShopAudience(shop.id, 'all').then(reportFailure)}
        />
        <ChoiceChip
          label="Chosen players"
          isSelected={mode === 'select'}
          onPress={() => void setShopAudience(shop.id, 'select').then(reportFailure)}
        />
      </View>
      {mode === 'select'
        ? Object.entries(players).map(([uid, member]) => {
            const isOn = !!shop.players?.[uid];
            const name = getMemberSheetName(member);
            return (
              <CheckRow
                key={uid}
                label={name}
                isChecked={isOn}
                onToggle={() => void setShopPlayer(shop.id, uid, member.name ?? name, !isOn).then(reportFailure)}
              />
            );
          })
        : null}
      <Stepper
        label={`Prices: ${modifier}%`}
        value={modifier}
        canDown={modifier > 0}
        canUp={modifier < 1000}
        onStep={delta => void setShopPriceModifier(shop.id, modifier + delta * 10).then(reportFailure)}
      />
      <SheetNote text="Prices as a percent of each item’s own price." />
    </SheetSection>
  );
}

// ─── DIALOGS ───

type ShopDetailsCardProps = { shop: Shop | null; onClose: () => void; onCreated: (id: string) => void };

function ShopDetailsCard({ shop, onClose, onCreated }: ShopDetailsCardProps) {
  const [name, setName] = useState(shop?.name ?? '');
  const [description, setDescription] = useState(shop?.description ?? '');
  const [error, setError] = useState('');
  const save = async () => {
    if (!name.trim()) return setError('Give the shop a name.');
    if (shop) {
      const failure = await updateShopDetails(shop.id, name, description);
      if (failure) return setError(failure);
    } else {
      const result = await createShop(name, description);
      if (result.error) return setError(result.error);
      if (result.id) onCreated(result.id);
    }
    onClose();
  };
  return (
    <ModalCard
      isVisible
      title={shop ? 'Edit shop' : 'New shop'}
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label={shop ? 'Save' : 'Create'} isPrimary onPress={() => void save()} />
        </>
      }
    >
      <FormField label="Name" value={name} onChangeText={setName} autoFocus />
      <FormField label="Description" value={description} onChangeText={setDescription} multiline />
      <FormMessage text={error} kind="error" />
    </ModalCard>
  );
}

function BuyCard({ shopId, entryId, onClose }: { shopId: string; entryId: string; onClose: () => void }) {
  const state = useAppStore();
  const [count, setCount] = useState(1);
  const [error, setError] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const shop = state.shops[shopId];
  const raw = shop?.stock?.[entryId];
  if (!shop || !raw) return null;
  const entry: ShopStockEntry = { ...raw, entryId };
  const limit = getBuyLimit(entry);
  const n = Math.min(count, limit);
  const template = getShopEntryTemplate(entry);
  const { priceCp, plan } = planPurchase(state, getItemTemplates(state.db), shop, entry, n);
  const unit = getShopEntryPrice(shop, entry);

  const buy = async () => {
    setIsBusy(true);
    const failure = await buyFromShop(shopId, entryId, n);
    setIsBusy(false);
    if (failure) return setError(failure);
    onClose();
  };

  return (
    <ModalCard
      isVisible
      title={`Buy ${template?.name ?? 'item'}`}
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton
            label={isBusy ? 'Buying…' : 'Buy'}
            isPrimary
            isDisabled={isBusy || !!plan.error || isSoldOut(entry)}
            onPress={() => void buy()}
          />
        </>
      }
    >
      <SheetNote text={`${formatCost(unit) || 'Free'} each · ${getStockLabel(entry)}`} />
      {limit > 1 ? (
        <Stepper
          label="How many"
          value={n}
          canDown={n > 1}
          canUp={n < limit}
          onStep={delta => setCount(Math.max(1, n + delta))}
        />
      ) : null}
      <SheetNote text={`Total: ${priceCp ? formatCost(convertCpToCoins(priceCp)) : 'Free'}`} />
      <FormMessage text={plan.error ? getPaymentErrorText(plan) : error} kind="error" />
    </ModalCard>
  );
}

function StockEntryCard({ shopId, entryId, onClose }: { shopId: string; entryId: string; onClose: () => void }) {
  const raw = useAppStore(state => state.shops[shopId]?.stock?.[entryId]);
  const entry: ShopStockEntry | null = raw ? { ...raw, entryId } : null;
  const [isUnlimited, setIsUnlimited] = useState(raw?.qty === SHOP_UNLIMITED);
  const [qtyText, setQtyText] = useState(String(raw && raw.qty !== SHOP_UNLIMITED ? raw.qty : 1));
  const [price, setPrice] = useState<Cost>(() =>
    entry ? getShopEntryBasePrice(entry) : { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
  );
  if (!entry) return null;
  const template = getShopEntryTemplate(entry);

  const save = async () => {
    const qty = isUnlimited ? null : Math.max(0, parseInt(qtyText, 10) || 0);
    reportFailure(await updateStockEntry(shopId, entryId, qty, price));
    onClose();
  };
  const remove = async () => {
    reportFailure(await removeStockEntry(shopId, entryId));
    onClose();
  };
  const resetPrice = () => {
    const cost = template?.cost;
    setPrice(Object.fromEntries(PRICE_DENOMS.map(d => [d, Number(cost?.[d]) || 0])) as Cost);
  };

  return (
    <ModalCard
      isVisible
      title={template?.name ?? 'Stock line'}
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Remove" onPress={() => void remove()} />
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton label="Save" isPrimary onPress={() => void save()} />
        </>
      }
    >
      <CheckRow label="Unlimited stock" isChecked={isUnlimited} onToggle={() => setIsUnlimited(!isUnlimited)} />
      {isUnlimited ? null : (
        <FormField label="In stock" value={qtyText} onChangeText={setQtyText} keyboardType="number-pad" />
      )}
      <View style={styles.priceRow}>
        {PRICE_DENOMS.map(denom => (
          <View key={denom} style={styles.priceField}>
            <FormField
              label={denom.toUpperCase()}
              value={String(price[denom] ?? 0)}
              keyboardType="number-pad"
              onChangeText={text => setPrice({ ...price, [denom]: Math.max(0, parseInt(text, 10) || 0) })}
            />
          </View>
        ))}
      </View>
      <SheetNote
        text={`Base price ${formatCost(price) || 'free'} (${convertCostToCp(price)} cp), before the shop’s markup.`}
      />
      <SmallButton label="Reset to the item’s price" onPress={resetPrice} />
    </ModalCard>
  );
}

function AddStockCard({ shopId, onClose }: { shopId: string; onClose: () => void }) {
  const db = useAppStore(state => state.db);
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const candidates = getShopAddCandidates(getItemTemplates(db), search).slice(0, SHOP_ADD_LIMIT);
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const add = async () => {
    reportFailure(await addItemsToShop(shopId, [...picked]));
    onClose();
  };
  return (
    <ModalCard
      isVisible
      title="Add items"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Cancel" onPress={onClose} />
          <SmallButton
            label={picked.size ? `Add ${picked.size}` : 'Add'}
            isPrimary
            isDisabled={!picked.size}
            onPress={() => void add()}
          />
        </>
      }
    >
      <FormField label="Search" value={search} onChangeText={setSearch} autoFocus autoCorrect={false} />
      {candidates.map(template => (
        <CheckRow
          key={template.id}
          label={template.name}
          hint={formatCost(template.cost) || undefined}
          isChecked={picked.has(template.id)}
          onToggle={() => toggle(template.id)}
        />
      ))}
    </ModalCard>
  );
}

const styles = StyleSheet.create({
  scroll: { alignItems: 'center', padding: 12 },
  page: { width: '100%', maxWidth: 760, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 6, padding: 10 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontSize: 15, fontWeight: '700' },
  price: { fontSize: 14, fontWeight: '700' },
  shelfHead: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  shopName: { fontSize: 22, fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  priceRow: { flexDirection: 'row', gap: 6 },
  priceField: { flex: 1 },
  pressed: { opacity: 0.6 },
});
