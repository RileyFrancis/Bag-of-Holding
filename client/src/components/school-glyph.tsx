// ─── school-glyph.tsx ───
// The eight schools of magic as glyphs, and the spell card's corner art: the
// school's glyph, large, under a patch of grime. Ported from the root
// img/icon/spells/*.svg, icons.css (.ico-school) and spells.css (.has-school-icon).
import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Image, LinearGradient, Mask, Path, Rect, Stop } from 'react-native-svg';

import { getSchoolGlyphName, type GlyphSchool } from '@/core/spellbook.ts';
import { MASK_CLEAR, MASK_OPAQUE, usePalette } from '@/theme/palette';

const GRIME_IMAGE = require('@/assets/images/grime.png');

// The root's school-*.svg strokes, on a 100×100 box.
type GlyphShape =
  | { kind: 'path'; d: string }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number };

const GLYPH_SHAPES: Record<GlyphSchool, GlyphShape[]> = {
  abjuration: [
    { kind: 'path', d: 'M26 14C22 28 24 46 34 52C42 56 58 56 66 52C76 46 78 28 74 14' },
    { kind: 'path', d: 'M50 22V92' },
    { kind: 'path', d: 'M40.6 70.42L59.4 63.58M40.6 81.58L59.4 88.42' },
  ],
  conjuration: [
    { kind: 'path', d: 'M18 10L50 88L82 10' },
    { kind: 'path', d: 'M24 22C40 20 60 20 76 22' },
    { kind: 'path', d: 'M12 48C24 36 38 36 50 46C62 56 76 56 88 44' },
  ],
  divination: [
    { kind: 'path', d: 'M50 10L11 77.55H89Z' },
    { kind: 'circle', cx: 50, cy: 55.03, r: 31.6 },
  ],
  enchantment: [
    {
      kind: 'path',
      d: 'M14 50C22 40 32 41 41 50C50 60 62 66 76 66A18 18 0 0 0 76 30A13 13 0 0 0 76 56A8 8 0 0 0 76 40A4.5 4.5 0 0 0 71.5 44.5',
    },
  ],
  evocation: [
    { kind: 'ellipse', cx: 50, cy: 50, rx: 34, ry: 17 },
    { kind: 'path', d: 'M49 12V88' },
    { kind: 'path', d: 'M25 36L15 29M75 36L85 29M25 64L15 72M74 63L85 70' },
  ],
  illusion: [
    { kind: 'path', d: 'M8 48C28 32 56 30 72 46C78 52 86 56 93 46' },
    { kind: 'path', d: 'M22 42C24 64 62 70 72 46' },
    { kind: 'path', d: 'M42 35C41 48 55 49.1 54 36.1' },
    { kind: 'path', d: 'M31.8 57.1L26 66.4M47.3 61.5V70.5M63.2 56.9L69.3 66' },
  ],
  necromancy: [
    { kind: 'path', d: 'M38 61.6C20 54.4 22 18.4 50 18.4C78 18.4 80 54.4 62 61.6' },
    { kind: 'path', d: 'M38 61.6V79.6H16V71.6M62 61.6V79.6H84V71.6' },
  ],
  transmutation: [
    { kind: 'path', d: 'M14 30L70 24' },
    { kind: 'path', d: 'M33 28L34 80' },
    { kind: 'path', d: 'M27 69L40 60' },
    { kind: 'path', d: 'M70 24C56 36 52 60 62 72C70 80 84 76 80 68C77 62 68 63 64 66' },
  ],
};

// The corner art's box on a spell card, in px from the card's inner top-right corner.
const CORNER_GLYPH_TOP = 10;
const CORNER_GLYPH_RIGHT = 12;
const CORNER_GLYPH_SIZE = 40;
// The grime patch reaches this far past the card's corner before being clipped back to it.
const GRIME_OVERHANG = 4;
const GRIME_OPACITY = 0.14;
// grime.png has a transparent margin (about 4% a side); drawn at 112% it falls outside the patch.
const GRIME_IMAGE_SCALE = 1.12;

// Text beside the corner art keeps this much room on its right.
export const SPELL_CARD_ART_INSET = 50;

// A gradient or mask id that is unique on the page (web shares one id space).
function useSvgId(prefix: string): string {
  return `${prefix}${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
}

type SchoolGlyphProps = { school: string; size: number; color?: string };

// A school's glyph in its tint (or `color`), fading to 40% on its left side;
// nothing for a school without one.
export function SchoolGlyph({ school, size, color }: SchoolGlyphProps) {
  const palette = usePalette();
  const gradientId = useSvgId('school-fade');
  const name = getSchoolGlyphName(school);
  if (!name) return null;
  const tint = color ?? palette.schools[name];
  const stroke = `url(#${gradientId})`;
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityRole="image" accessibilityLabel={school.trim()}>
      <Defs>
        <LinearGradient id={gradientId} x1={0} y1={0} x2={100} y2={0} gradientUnits="userSpaceOnUse">
          <Stop offset={0} stopColor={tint} stopOpacity={0.4} />
          <Stop offset={1} stopColor={tint} stopOpacity={1} />
        </LinearGradient>
      </Defs>
      <G fill="none" stroke={stroke} strokeWidth={6} strokeLinecap="round" strokeLinejoin="round">
        {GLYPH_SHAPES[name].map((shape, i) => {
          if (shape.kind === 'circle') return <Circle key={i} cx={shape.cx} cy={shape.cy} r={shape.r} />;
          if (shape.kind === 'ellipse') {
            return <Ellipse key={i} cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} />;
          }
          return <Path key={i} d={shape.d} />;
        })}
      </G>
    </Svg>
  );
}

// Whether a spell card draws corner art for this school.
export function hasSpellCardArt(school: string): boolean {
  return getSchoolGlyphName(school) !== null;
}

// The spell card's corner: the school's glyph, large, with a grime stain over it
// that fades to nothing along its whole left and bottom edges. Render it first
// inside a card with `overflow: 'hidden'`, so the text draws over it.
export function SpellCardArt({ school }: { school: string }) {
  if (!hasSpellCardArt(school)) return null;
  return (
    <>
      <View
        style={styles.glyph}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <SchoolGlyph school={school} size={CORNER_GLYPH_SIZE} />
      </View>
      <GrimePatch />
    </>
  );
}

// The patch's bottom-left corner is placed so the glyph's bottom-left corner sits
// at the middle of its diagonal, hence each side is twice the glyph's reach.
const PATCH_WIDTH = 2 * (CORNER_GLYPH_RIGHT + CORNER_GLYPH_SIZE + GRIME_OVERHANG);
const PATCH_HEIGHT = 2 * (CORNER_GLYPH_TOP + CORNER_GLYPH_SIZE + GRIME_OVERHANG);

// Drawn on the card's padding box, so the overhang past its top and right is cut off.
function GrimePatch() {
  const fadeLeftId = useSvgId('grime-left');
  const fadeDownId = useSvgId('grime-down');
  const maskId = useSvgId('grime-mask');
  const width = PATCH_WIDTH - GRIME_OVERHANG;
  const height = PATCH_HEIGHT - GRIME_OVERHANG;
  // The patch in the svg's own space: its top-right corner hangs past the svg's.
  const top = -GRIME_OVERHANG;
  const imageWidth = PATCH_WIDTH * GRIME_IMAGE_SCALE;
  const imageHeight = PATCH_HEIGHT * GRIME_IMAGE_SCALE;
  return (
    <Svg width={width} height={height} style={styles.grime} pointerEvents="none">
      <Defs>
        <LinearGradient id={fadeLeftId} x1={0} y1={0} x2={PATCH_WIDTH} y2={0} gradientUnits="userSpaceOnUse">
          <Stop offset={0} stopColor={MASK_CLEAR} />
          <Stop offset={1} stopColor={MASK_OPAQUE} />
        </LinearGradient>
        <LinearGradient id={fadeDownId} x1={0} y1={top} x2={0} y2={top + PATCH_HEIGHT} gradientUnits="userSpaceOnUse">
          <Stop offset={0} stopColor={MASK_CLEAR} stopOpacity={0} />
          <Stop offset={1} stopColor={MASK_CLEAR} stopOpacity={1} />
        </LinearGradient>
        {/* Clear laid over the left fade by the downward one multiplies the two: faded on both edges. */}
        <Mask id={maskId} x={0} y={top} width={PATCH_WIDTH} height={PATCH_HEIGHT} maskUnits="userSpaceOnUse">
          <Rect x={0} y={top} width={PATCH_WIDTH} height={PATCH_HEIGHT} fill={`url(#${fadeLeftId})`} />
          <Rect x={0} y={top} width={PATCH_WIDTH} height={PATCH_HEIGHT} fill={`url(#${fadeDownId})`} />
        </Mask>
      </Defs>
      <G mask={`url(#${maskId})`} opacity={GRIME_OPACITY}>
        <Image
          href={GRIME_IMAGE}
          x={(PATCH_WIDTH - imageWidth) / 2}
          y={top + (PATCH_HEIGHT - imageHeight) / 2}
          width={imageWidth}
          height={imageHeight}
          preserveAspectRatio="none"
        />
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({
  glyph: {
    position: 'absolute',
    top: CORNER_GLYPH_TOP,
    right: CORNER_GLYPH_RIGHT,
    width: CORNER_GLYPH_SIZE,
    height: CORNER_GLYPH_SIZE,
  },
  grime: { position: 'absolute', top: 0, right: 0 },
});
