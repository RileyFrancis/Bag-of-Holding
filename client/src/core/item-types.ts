// ─── item-types.ts ───
// The shapes of item templates and placed instances, as the save file and
// party data hold them (see the root CLAUDE.md § State).

// A grid footprint: rows of 0/1 cells, every row the same width.
export type Shape = number[][];

export type Rarity = 'common' | 'uncommon' | 'rare' | 'very_rare' | 'legendary' | 'artifact' | 'special';

export type CoinDenom = 'cp' | 'sp' | 'ep' | 'gp' | 'pp';

export type Cost = Record<CoinDenom, number>;

// One parsed "<label> (<rarity>, <cost>)" entry from items.csv's variants column.
export type VariantSpec = {
  label: string;
  rarity?: Rarity;
  cost?: string;
};

// An item template: a row of state.db. Built-in, custom and homebrew items all use it.
export type ItemTemplate = {
  id: string;
  name: string;
  rarity: Rarity;
  description: string;
  cost: Cost;
  tags: string[];
  damage?: string;
  damageType?: string;
  attunement: boolean;
  attunementNote?: string;
  stackSize?: number;
  image: string;
  shape: Shape;
  container?: boolean;
  containerRows?: number;
  containerCols?: number;
  properties: string[];
  mastery?: string;
  source?: string;
  consumable?: boolean;
  // A family header: in state.db, but never placeable, draggable, sellable or saved.
  abstract?: boolean;
  magicOf?: string;
  variantSpecs: VariantSpec[];
  variantIds: string[];
  variantOf?: string;
  variantLabel?: string;
  familySize?: number;
  rarityVaries?: boolean;
  // Old saves and party data: read through getItemStackSize(), never directly.
  stackable?: boolean;
  weightEach?: number;
};

// An owned item. `row: null` means stashed (owned, not on the grid).
export type ItemInstance = {
  id: string;
  templateId: string;
  rotation: number;
  row: number | null;
  col: number | null;
  stackCount: number;
  containerId?: string | null;
  grantedBy?: string;
};
