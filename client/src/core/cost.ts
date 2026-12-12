// ─── cost.ts ───
// Coin costs: parsing items.csv text, normalizing saved values, formatting.
import type { CoinDenom, Cost } from './item-types.ts';

export const COIN_DENOMS: readonly CoinDenom[] = ['cp', 'sp', 'ep', 'gp', 'pp'];

// A cost of nothing, as a fresh object.
export function createZeroCost(): Cost {
  return { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
}

// Parses cost text from items.csv: "1gp 5sp", or a plain number meaning gp.
export function parseCostText(text: string | undefined | null): Cost {
  const cost = createZeroCost();
  if (!text || !text.trim()) return cost;
  const trimmed = text.trim();
  if (/^[\d.]+$/.test(trimmed)) return { ...cost, gp: parseFloat(trimmed) };
  const coinPattern = /(\d+(?:\.\d+)?)\s*(cp|sp|ep|gp|pp)/gi;
  let match: RegExpExecArray | null;
  while ((match = coinPattern.exec(trimmed)) !== null) {
    const denom = match[2].toLowerCase() as CoinDenom;
    cost[denom] += parseFloat(match[1]);
  }
  return cost;
}

// Normalizes a saved cost (object, bare gp number, or missing) to every denomination.
export function normalizeCost(value: unknown): Cost {
  if (typeof value === 'object' && value !== null) return { ...createZeroCost(), ...value };
  if (typeof value === 'number') return { ...createZeroCost(), gp: value };
  return createZeroCost();
}

// Whether a cost is anything above zero.
export function hasCost(value: unknown): boolean {
  const cost = normalizeCost(value);
  return COIN_DENOMS.some(denom => cost[denom]);
}

// A cost as text, largest coin first ("1 gp 5 sp"), or '—' when free.
export function formatCost(value: unknown): string {
  const cost = normalizeCost(value);
  const parts = [...COIN_DENOMS]
    .reverse()
    .filter(denom => cost[denom])
    .map(denom => `${cost[denom]} ${denom}`);
  return parts.length ? parts.join(' ') : '—';
}

// The cost with `gp` more gold pieces.
export function addGpToCost(cost: Cost, gp: number): Cost {
  return { ...cost, gp: (cost.gp ?? 0) + gp };
}
