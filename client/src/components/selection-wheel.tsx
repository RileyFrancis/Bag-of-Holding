// ─── selection-wheel.tsx ───
// A ring of options that opens under a held press: drag toward one and let go to
// choose it; let go in the middle (or on a greyed option) to back out. A caption
// over the ring says what letting go will do. Wrap any
// view in <HoldWheel>; the ring itself is drawn by the one <SelectionWheelHost>
// at the app's root, so no scroll view or card can clip it. Ported from the root
// spells.js cast wheel, with letting go in the middle cancelling, not casting.
import { useEffect, useId, type ReactNode } from 'react';
import {
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
  type AccessibilityActionInfo,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { create } from 'zustand';

import {
  getWheelAimedIndex,
  getWheelCenter,
  getWheelOptionOffset,
  getWheelRadius,
  WHEEL_BUBBLE_SIZE,
  WHEEL_DEADZONE,
  type WheelPoint,
} from '@/core/selection-wheel.ts';
import { usePalette } from '@/theme/palette';

const DEFAULT_HOLD_MS = 280; // how long a press is held before the ring opens
const CAPTION_WIDTH = 160; // px
const CAPTION_HEIGHT = 40; // px, room for two lines
const CAPTION_GAP = 10; // px between the ring and its caption

export type WheelOption = {
  key: string;
  // Large, in the option's bubble ("3rd").
  label: string;
  // Small, under the label ("2 left").
  sublabel?: string;
  // In the middle of the ring while this option is aimed at, and its screen-reader action.
  caption: string;
  // Shown greyed; letting go on it chooses nothing.
  isDisabled?: boolean;
  // A dashed rim, to set a kind of option apart (Pact Magic slots).
  isDashed?: boolean;
};

// ─── THE OPEN RING ───
// Ephemeral gesture state, not app state: it lives only while a finger is down.

type OpenWheel = {
  ownerId: string;
  press: WheelPoint;
  options: WheelOption[];
  aimedIndex: number | null;
  cancelCaption: string;
};

const useWheelStore = create<{ wheel: OpenWheel | null }>(() => ({ wheel: null }));

function openWheel(wheel: OpenWheel): void {
  useWheelStore.setState({ wheel });
}

function aimWheel(ownerId: string, aimedIndex: number | null): void {
  const { wheel } = useWheelStore.getState();
  if (wheel?.ownerId === ownerId && wheel.aimedIndex !== aimedIndex) {
    useWheelStore.setState({ wheel: { ...wheel, aimedIndex } });
  }
}

function closeWheel(ownerId: string): void {
  if (useWheelStore.getState().wheel?.ownerId === ownerId) useWheelStore.setState({ wheel: null });
}

// ─── HOLD WHEEL ───

type HoldWheelProps<T extends WheelOption> = {
  options: T[];
  onSelect: (option: T) => void;
  // What letting go in the middle says it will do.
  cancelCaption?: string;
  holdMs?: number;
  isDisabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

// Wraps `children` so a held press opens the ring of `options`. A drag before the
// hold ends is left to the scroll view around it, so lists still scroll. Taps
// inside reach the children as usual; once the ring opens they are cancelled.
export function HoldWheel<T extends WheelOption>({
  options,
  onSelect,
  cancelCaption = 'Cancel',
  holdMs = DEFAULT_HOLD_MS,
  isDisabled = false,
  style,
  children,
}: HoldWheelProps<T>) {
  const ownerId = useId();
  const gesture = usePanGesture({
    enabled: !isDisabled && options.length > 0,
    activateAfterLongPress: holdMs,
    runOnJS: true,
    onActivate: event =>
      openWheel({
        ownerId,
        press: { x: event.absoluteX - event.translationX, y: event.absoluteY - event.translationY },
        options,
        aimedIndex: null,
        cancelCaption,
      }),
    onUpdate: event => aimWheel(ownerId, getWheelAimedIndex(event.translationX, event.translationY, options.length)),
    onDeactivate: event => {
      closeWheel(ownerId);
      if (event.canceled) return;
      const index = getWheelAimedIndex(event.translationX, event.translationY, options.length);
      const chosen = index === null ? null : options[index];
      if (chosen && !chosen.isDisabled) onSelect(chosen);
    },
    onFinalize: () => closeWheel(ownerId),
  });

  // A card unmounted mid-hold (a sync redrew the list) takes its ring with it.
  useEffect(() => () => closeWheel(ownerId), [ownerId]);

  return (
    // pan-y leaves vertical swipes to the browser on a touch screen, so a list of these still scrolls on the web.
    <GestureDetector gesture={gesture} touchAction="pan-y" userSelect="none">
      <View style={style}>{children}</View>
    </GestureDetector>
  );
}

// Screen-reader actions standing in for the ring: one per option that can be chosen.
// Spread the result onto the wrapped view's focusable element.
export function getWheelAccessibilityProps<T extends WheelOption>(
  options: T[],
  onSelect: (option: T) => void,
): {
  accessibilityActions: AccessibilityActionInfo[];
  onAccessibilityAction: (event: AccessibilityActionEvent) => void;
} {
  const usable = options.filter(option => !option.isDisabled);
  return {
    accessibilityActions: usable.map(option => ({ name: option.key, label: option.caption })),
    onAccessibilityAction: event => {
      const chosen = usable.find(option => option.key === event.nativeEvent.actionName);
      if (chosen) onSelect(chosen);
    },
  };
}

// ─── HOST ───

// Draws the open ring over everything. Mount once, last inside the root view.
export function SelectionWheelHost() {
  const wheel = useWheelStore(state => state.wheel);
  const screen = useWindowDimensions();
  const palette = usePalette();
  if (!wheel) return null;

  const count = wheel.options.length;
  const radius = getWheelRadius(count);
  const center = getWheelCenter(wheel.press, screen, radius);
  const aimed = wheel.aimedIndex === null ? null : wheel.options[wheel.aimedIndex];
  // The caption rides above the ring, clear of the thumb, or below it when the ring is near the top.
  const reach = radius + WHEEL_BUBBLE_SIZE / 2 + CAPTION_GAP;
  const captionTop = center.y - reach - CAPTION_HEIGHT >= 0 ? -reach - CAPTION_HEIGHT : reach;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={[styles.anchor, { left: center.x, top: center.y }]}>
        {/* The middle, where letting go backs out; marked at the press point, which aiming is measured from. */}
        <View
          style={[
            styles.deadzone,
            {
              left: wheel.press.x - center.x - WHEEL_DEADZONE,
              top: wheel.press.y - center.y - WHEEL_DEADZONE,
              borderColor: aimed ? palette.border2 : palette.accent,
              backgroundColor: palette.panel,
              opacity: aimed ? 0.5 : 0.85,
            },
          ]}
        />
        {wheel.options.map((option, i) => (
          <WheelBubble
            key={option.key}
            option={option}
            offset={getWheelOptionOffset(i, count, radius)}
            delayMs={i * 18}
            isAimed={i === wheel.aimedIndex}
          />
        ))}
        <View style={[styles.captionBox, { top: captionTop }]}>
          <Text
            style={[
              styles.caption,
              {
                color: aimed?.isDisabled ? palette.danger : aimed ? palette.text : palette.textDim,
                backgroundColor: palette.panel,
                borderColor: aimed && !aimed.isDisabled ? palette.accent : palette.border,
              },
            ]}
            numberOfLines={2}
          >
            {aimed ? aimed.caption : wheel.cancelCaption}
          </Text>
        </View>
      </View>
    </View>
  );
}

type WheelBubbleProps = { option: WheelOption; offset: WheelPoint; delayMs: number; isAimed: boolean };

// One option, springing out of the press point.
function WheelBubble({ option, offset, delayMs, isAimed }: WheelBubbleProps) {
  const palette = usePalette();
  let fill = palette.panel;
  let rim = palette.border2;
  let ink = palette.text;
  if (isAimed && option.isDisabled) [fill, rim, ink] = [palette.danger, palette.danger, palette.onAccent];
  else if (isAimed) [fill, rim, ink] = [palette.accent, palette.accent, palette.onAccent];
  return (
    <Animated.View
      entering={ZoomIn.duration(160).delay(delayMs)}
      style={[styles.bubbleSlot, { left: offset.x - WHEEL_BUBBLE_SIZE / 2, top: offset.y - WHEEL_BUBBLE_SIZE / 2 }]}
    >
      <View
        style={[
          styles.bubble,
          {
            backgroundColor: fill,
            borderColor: rim,
            borderStyle: option.isDashed ? 'dashed' : 'solid',
            boxShadow: `0 3px 10px ${palette.scrim}`,
            opacity: option.isDisabled && !isAimed ? 0.5 : 1,
            transform: [{ scale: isAimed ? 1.12 : 1 }],
          },
        ]}
      >
        <Text style={[styles.bubbleLabel, { color: ink }]} numberOfLines={1}>
          {option.label}
        </Text>
        {option.sublabel ? (
          <Text style={[styles.bubbleSublabel, { color: isAimed ? ink : palette.textDim }]} numberOfLines={1}>
            {option.sublabel}
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', width: 0, height: 0 },
  deadzone: {
    position: 'absolute',
    width: WHEEL_DEADZONE * 2,
    height: WHEEL_DEADZONE * 2,
    borderRadius: WHEEL_DEADZONE,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  bubbleSlot: { position: 'absolute', width: WHEEL_BUBBLE_SIZE, height: WHEEL_BUBBLE_SIZE },
  bubble: {
    flex: 1,
    borderRadius: WHEEL_BUBBLE_SIZE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  bubbleLabel: { fontSize: 16, fontWeight: '700' },
  bubbleSublabel: { fontSize: 9, fontWeight: '600', letterSpacing: 0.3, textTransform: 'uppercase' },
  captionBox: {
    position: 'absolute',
    left: -CAPTION_WIDTH / 2,
    width: CAPTION_WIDTH,
    height: CAPTION_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    textAlign: 'center',
    textTransform: 'uppercase',
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    overflow: 'hidden',
  },
});
