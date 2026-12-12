// ─── palette.ts ───
// The two palettes, ported from ../src/css/tokens.css. Every colour in a style
// comes from here; never write a colour literal in a component.
import { useColorScheme } from 'react-native';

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
};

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
};

// The palette for the device's current light/dark setting.
export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}
