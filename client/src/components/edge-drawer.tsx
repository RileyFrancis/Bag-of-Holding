// ─── edge-drawer.tsx ───
// A panel behind a tab on the screen's right edge: the spell list beside Your
// Spells, the item list beside the inventory. A wide screen docks it beside the
// page; a narrow one slides it over most of the page, leaving a strip in view so
// what it adds can be seen landing.
import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { usePalette } from '@/theme/palette';

const DOCK_MIN_WIDTH = 960; // px of screen from which the panel sits beside the page
const PANEL_MAX_WIDTH = 440; // px
const PANEL_MIN_WIDTH = 280; // px
const PANEL_SCREEN_SHARE = 0.82; // of a narrow screen; the rest keeps the page in view
const SLIDE_MS = 220;
export const EDGE_HANDLE_WIDTH = 30; // px; pages pad their right edge by this, clear of the tab

type EdgeDrawerProps = {
  isOpen: boolean;
  onToggle: () => void;
  // What the panel is, for the tab's screen-reader label ("the spell list").
  name: string;
  // A dot on the tab, and why, while something in the panel waits for the player.
  pendingHint?: string;
  children: ReactNode;
};

// Whether the panel sits beside the page on a screen this wide, rather than over it.
export function isEdgeDrawerDocked(screenWidth: number): boolean {
  return screenWidth >= DOCK_MIN_WIDTH;
}

// The panel and its edge tab. The panel is mounted on first open and kept, so a
// long list isn't rebuilt on every slide.
export function EdgeDrawer({ isOpen, onToggle, name, pendingHint, children }: EdgeDrawerProps) {
  const palette = usePalette();
  const screen = useWindowDimensions();
  const isDocked = isEdgeDrawerDocked(screen.width);
  const panelWidth = isDocked
    ? PANEL_MAX_WIDTH
    : Math.round(Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, screen.width * PANEL_SCREEN_SHARE)));
  const [hasOpened, setHasOpened] = useState(isOpen);
  if (isOpen && !hasOpened) setHasOpened(true);

  const progress = useSharedValue(isOpen ? 1 : 0);
  useEffect(() => {
    progress.set(withTiming(isOpen ? 1 : 0, { duration: SLIDE_MS }));
  }, [isOpen, progress]);
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.get()) * panelWidth }] }));

  // Android's back button closes the panel before it leaves the page.
  useEffect(() => {
    if (!isOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onToggle();
      return true;
    });
    return () => subscription.remove();
  }, [isOpen, onToggle]);

  const handle = <EdgeHandle isOpen={isOpen} name={name} pendingHint={pendingHint} onPress={onToggle} />;
  const panel = hasOpened ? (
    <View
      style={[styles.panel, { width: panelWidth, backgroundColor: palette.panel, borderLeftColor: palette.border2 }]}
      accessibilityElementsHidden={!isOpen}
      importantForAccessibility={isOpen ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isOpen ? 'auto' : 'none'}
    >
      {children}
    </View>
  ) : null;

  if (isDocked) {
    return (
      <View style={styles.docked}>
        {handle}
        {isOpen ? panel : null}
      </View>
    );
  }
  return (
    <Animated.View
      style={[styles.sliding, { width: panelWidth + EDGE_HANDLE_WIDTH, right: 0 }, slideStyle]}
      pointerEvents="box-none"
    >
      {handle}
      {panel}
    </Animated.View>
  );
}

type EdgeHandleProps = { isOpen: boolean; name: string; pendingHint?: string; onPress: () => void };

// The edge tab: an arrow pointing the way the panel will move, and a dot while something waits.
function EdgeHandle({ isOpen, name, pendingHint, onPress }: EdgeHandleProps) {
  const palette = usePalette();
  return (
    <View style={styles.handleColumn} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isOpen ? `Hide ${name}` : `Show ${name}`}
        accessibilityHint={pendingHint && !isOpen ? pendingHint : undefined}
        accessibilityState={{ expanded: isOpen }}
        hitSlop={{ top: 12, bottom: 12, left: 12 }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.handle,
          { backgroundColor: palette.panel, borderColor: palette.border2, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Text style={[styles.handleArrow, { color: palette.accent }]}>{isOpen ? '›' : '‹'}</Text>
        {pendingHint ? <View style={[styles.handleDot, { backgroundColor: palette.pending }]} /> : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  docked: { flexDirection: 'row' },
  sliding: { position: 'absolute', top: 0, bottom: 0, flexDirection: 'row' },
  panel: { borderLeftWidth: 1 },
  handleColumn: { width: EDGE_HANDLE_WIDTH, justifyContent: 'center' },
  handle: {
    width: EDGE_HANDLE_WIDTH,
    height: 64,
    borderWidth: 1,
    borderRightWidth: 0,
    borderTopLeftRadius: 10,
    borderBottomLeftRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleArrow: { fontSize: 26, fontWeight: '700', lineHeight: 30 },
  handleDot: { position: 'absolute', top: 6, right: 6, width: 8, height: 8, borderRadius: 4 },
});
