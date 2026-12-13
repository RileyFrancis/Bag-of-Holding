// ─── selection-wheel.ts ───
// The geometry of the hold-and-drag selection wheel: where each option sits on
// the ring, which one a drag points at, and where the ring is drawn so it stays
// on screen. Options run clockwise from twelve o'clock; aiming is by direction
// from the press point, so a ring nudged away from a screen edge still aims true.

export const WHEEL_BUBBLE_SIZE = 54; // px, one option's diameter
export const WHEEL_DEADZONE = 30; // px from the press point; letting go inside it cancels
const WHEEL_MIN_RADIUS = 78; // px, press point to the middle of each option
const WHEEL_BUBBLE_GAP = 10; // px between neighbouring options on a crowded ring
const WHEEL_EDGE_PAD = 8; // px kept between the ring and the screen edge

export type WheelPoint = { x: number; y: number };

// The ring's radius: wide enough that `count` options never touch.
export function getWheelRadius(count: number): number {
  return Math.max(WHEEL_MIN_RADIUS, (count * (WHEEL_BUBBLE_SIZE + WHEEL_BUBBLE_GAP)) / (2 * Math.PI));
}

// An option's direction in radians, screen-style (y down): the first points straight up.
export function getWheelOptionAngle(index: number, count: number): number {
  return -Math.PI / 2 + (index / count) * Math.PI * 2;
}

// An option's centre relative to the ring's centre.
export function getWheelOptionOffset(index: number, count: number, radius: number): WheelPoint {
  const angle = getWheelOptionAngle(index, count);
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

// The option a drag of (dx, dy) from the press point aims at, or null inside the
// deadzone (letting go there cancels).
export function getWheelAimedIndex(dx: number, dy: number, count: number): number | null {
  if (count <= 0 || Math.hypot(dx, dy) < WHEEL_DEADZONE) return null;
  const aim = Math.atan2(dy, dx);
  const getOff = (i: number) => {
    const delta = aim - getWheelOptionAngle(i, count);
    return Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta)));
  };
  let best = 0;
  for (let i = 1; i < count; i++) if (getOff(i) < getOff(best)) best = i;
  return best;
}

// Where to draw the ring for a press at `press`: the press point, nudged only as
// far as it takes to keep every option on a `screen`-sized surface.
export function getWheelCenter(
  press: WheelPoint,
  screen: { width: number; height: number },
  radius: number,
): WheelPoint {
  const reach = radius + WHEEL_BUBBLE_SIZE / 2 + WHEEL_EDGE_PAD;
  const clamp = (value: number, size: number) =>
    size < reach * 2 ? size / 2 : Math.max(reach, Math.min(value, size - reach));
  return { x: clamp(press.x, screen.width), y: clamp(press.y, screen.height) };
}
