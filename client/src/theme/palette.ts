// ─── palette.ts ───
// The two palettes, ported from ../src/css/tokens.css. Every colour in a style
// comes from here; never write a colour literal in a component.
import { useColorScheme } from 'react-native';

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
};

// The palette for the device's current light/dark setting.
export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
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
