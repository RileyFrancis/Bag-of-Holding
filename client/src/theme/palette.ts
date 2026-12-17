// ─── palette.ts ───
// The two palettes, ported from ../src/css/tokens.css. Every colour in a style
// comes from here; never write a colour literal in a component.
import { useColorScheme } from 'react-native';

import type { CoinDenom, Rarity } from '@/core/item-types.ts';
import type { GlyphSchool } from '@/core/spellbook.ts';

export type Palette = {
  bg: string;
  surface: string;
  panel: string;
  border: string;
  border2: string;
  text: string;
  textDim: string;
  accent: string;
  accentSoft: string;
  // Recessed wells: text inputs.
  field: string;
  // Text on an accent fill.
  onAccent: string;
  danger: string;
  // The veil behind a modal (the root's backdrop gradient at its edge).
  scrim: string;
  // A choice still waiting to be made (the root's `--pending` glow).
  pending: string;
  // Food gone off.
  spoiled: string;
  // Each school of magic's tint on its glyph: a school is read by its colour as much as its shape.
  schools: Record<GlyphSchool, string>;
  // An item's edge and fill, by rarity.
  rarity: Record<Rarity, string>;
  // Coin metals: bright gold and silver vanish on parchment, so each theme tunes them.
  coins: Record<CoinDenom, string>;
  // The inventory's three carry zones: unencumbered, Encumbered, Heavily Encumbered.
  zones: {
    normalBg: string;
    normalLine: string;
    encBg: string;
    encLine: string;
    heavyBg: string;
    heavyLine: string;
    encBoundary: string;
    heavyBoundary: string;
  };
  // The weight readout at each encumbrance level.
  encumbrance: { ok: string; warn: string; heavy: string };
  // The hit point bar: above half, down to a quarter, below that.
  health: { high: string; mid: string; low: string };
  // Text over a placed item, and the seams between its own cells.
  itemLabel: string;
  itemInnerBorder: string;
  // The cells a held or dragged item would land on.
  ghostValid: string;
  ghostInvalid: string;
  ghostOutline: string;
};

// Luminance-mask values, never painted: opaque keeps what is under the mask, clear hides it.
export const MASK_OPAQUE = '#ffffff';
export const MASK_CLEAR = '#000000';

// The two inks text is set in on a colour the player chose (tokens.css --ink, --paper).
const DARK_INK = '#1a1206';
const LIGHT_INK = '#fdf6e4';

// The grounds are tokens.css's oklch() values converted to sRGB hex.
export const LIGHT_PALETTE: Palette = {
  bg: '#3b321a',
  surface: '#efe4c8',
  panel: '#f7eed8',
  border: '#c4ab7e',
  border2: '#a3855a',
  text: '#33281a',
  textDim: '#71603f',
  accent: '#8a5a1c',
  accentSoft: '#b08542',
  field: '#ded0ae',
  onAccent: '#fdf6e4',
  danger: '#a3291f',
  scrim: 'rgba(12, 8, 3, 0.72)',
  pending: '#d0241b',
  spoiled: '#5e8c2e',
  schools: {
    abjuration: '#2f8fc4',
    conjuration: '#c8640e',
    divination: '#5a4fc8',
    enchantment: '#c93f8a',
    evocation: '#c62f24',
    illusion: '#6b7683',
    necromancy: '#4f9a0c',
    transmutation: '#a8800a',
  },
  rarity: {
    common: '#6d6355',
    uncommon: '#2c7d34',
    rare: '#1b62b4',
    very_rare: '#6f2fae',
    legendary: '#b85f00',
    artifact: '#a02b1c',
    special: '#b83a7d',
  },
  coins: { pp: '#55688a', gp: '#9a7508', ep: '#3f7e96', sp: '#6f6f6f', cp: '#8a4f1e' },
  zones: {
    normalBg: '#e6d8b8',
    normalLine: '#c9b085',
    encBg: '#e8d3a0',
    encLine: '#c4a052',
    heavyBg: '#e6c3ae',
    heavyLine: '#c08466',
    encBoundary: '#a8761e',
    heavyBoundary: '#9e3b28',
  },
  encumbrance: { ok: '#4a7a2c', warn: '#b06a10', heavy: '#a3291f' },
  health: { high: '#4a7a2c', mid: '#b06a10', low: '#a3291f' },
  itemLabel: '#2a2015',
  itemInnerBorder: 'rgba(60, 40, 12, 0.14)',
  ghostValid: 'rgba(58, 140, 40, 0.28)',
  ghostInvalid: 'rgba(170, 40, 30, 0.28)',
  ghostOutline: 'rgba(52, 34, 10, 0.75)',
};

export const DARK_PALETTE: Palette = {
  bg: '#2c1f09',
  surface: '#1d1710',
  panel: '#262017',
  border: '#3d3122',
  border2: '#5b4831',
  text: '#e9dcc0',
  textDim: '#a08d6c',
  accent: '#d4a24c',
  accentSoft: '#b8873a',
  field: '#14100b',
  onAccent: '#1a1206',
  danger: '#d9584f',
  scrim: 'rgba(12, 8, 3, 0.72)',
  pending: '#ff4b3e',
  spoiled: '#8cc152',
  schools: {
    abjuration: '#6cc8f5',
    conjuration: '#ff9a3c',
    divination: '#8f86ff',
    enchantment: '#ff8fca',
    evocation: '#ff5a4a',
    illusion: '#c9d2dc',
    necromancy: '#8cff2e',
    transmutation: '#f2c94c',
  },
  rarity: {
    common: '#b3a894',
    uncommon: '#56d95f',
    rare: '#4a9de8',
    very_rare: '#a86ff0',
    legendary: '#ff9a2e',
    artifact: '#ef5a48',
    special: '#ff9fd0',
  },
  coins: { pp: '#b0c4de', gp: '#ffd700', ep: '#7ec8e3', sp: '#c0c0c0', cp: '#cc8543' },
  zones: {
    normalBg: '#201a13',
    normalLine: '#3b3022',
    encBg: '#241a0c',
    encLine: '#4a3512',
    heavyBg: '#26120d',
    heavyLine: '#4d2018',
    encBoundary: '#a8761e',
    heavyBoundary: '#a8402e',
  },
  encumbrance: { ok: '#7ac74f', warn: '#e0a020', heavy: '#e05545' },
  health: { high: '#7ac74f', mid: '#e0a020', low: '#e05545' },
  itemLabel: 'rgba(255, 248, 232, 0.94)',
  itemInnerBorder: 'rgba(255, 240, 210, 0.1)',
  ghostValid: 'rgba(60, 220, 60, 0.24)',
  ghostInvalid: 'rgba(220, 60, 45, 0.28)',
  ghostOutline: 'rgba(255, 244, 220, 0.72)',
};

// The palette for the device's current light/dark setting.
export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

// A #rrggbb palette colour at `alpha` opacity (0–1), for the tinted fills the
// root mixes with color-mix().
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Whether the palette is the dark one, for the few tints the themes mix differently.
export function isDarkPalette(palette: Palette): boolean {
  return palette === DARK_PALETTE;
}

function getRelativeLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function getContrastRatio(a: string, b: string): number {
  const la = getRelativeLuminance(a);
  const lb = getRelativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Whichever ink reads better on a #rrggbb fill, such as a crest's chosen colour.
export function getReadableInkOn(hex: string): string {
  return getContrastRatio(hex, DARK_INK) >= getContrastRatio(hex, LIGHT_INK) ? DARK_INK : LIGHT_INK;
}
