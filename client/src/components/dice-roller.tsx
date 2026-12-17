// ─── dice-roller.tsx ───
// Rolling dice: sheet targets that roll on a tap (held, a ring offers advantage
// or disadvantage), the dice tray for a free handful, and the card that shows
// your newest roll. Ported from the root dice.js. A roll needs no campaign; at a
// table it is also said in the chat.
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import {
  formatRollDetailLine,
  getDockRollSpec,
  getRollCritClass,
  getRollModeLabel,
  getSheetRollSpec,
  type DiceGroup,
  type Roll,
  type RollMode,
  type SheetRollKey,
} from '@/core/dice.ts';
import type { GameData } from '@/core/game-data.ts';
import { DICE_FACES } from '@/core/rest.ts';
import { useAppStore } from '@/state/app-store';
import { rollDice } from '@/state/table-talk';
import { usePalette, type Palette } from '@/theme/palette';

import { getWheelAccessibilityProps, HoldWheel, type WheelOption } from './selection-wheel';
import { ModalCard, SheetNote, SmallButton, Stepper } from './sheet-controls';

const ROLL_CARD_MS = 4500; // how long the newest roll stays on screen

type ModeOption = WheelOption & { mode: RollMode };

const MODE_OPTIONS: ModeOption[] = [
  { key: 'adv', label: 'Adv', caption: 'Roll with advantage', mode: 'adv' },
  { key: 'dis', label: 'Dis', caption: 'Roll with disadvantage', mode: 'dis' },
];

type RollTargetProps = {
  rollKey: SheetRollKey;
  character: CharacterMeta;
  data: GameData;
  // What the roll is, for screen readers ("Stealth +5").
  label: string;
  // Sizes the target where it sits; what it wraps grows to fill it.
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
};

// A sheet number that rolls: tap for a straight roll, hold for the advantage ring.
// The modifier is read from the sheet at the moment of the roll.
export function RollTarget({ rollKey, character, data, label, style, children }: RollTargetProps) {
  const roll = (mode: RollMode) => {
    const spec = getSheetRollSpec(rollKey, character, data);
    if (spec) rollDice(spec, mode);
  };
  const choose = (option: ModeOption) => roll(option.mode);
  return (
    <HoldWheel options={MODE_OPTIONS} onSelect={choose} cancelCaption="Don’t roll" style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Roll ${label}`}
        accessibilityHint="Hold for advantage or disadvantage"
        {...getWheelAccessibilityProps(MODE_OPTIONS, choose)}
        onPress={() => roll('normal')}
        hitSlop={4}
        style={({ pressed }) => [styles.rollFill, pressed && styles.pressed]}
      >
        {children}
      </Pressable>
    </HoldWheel>
  );
}

// ─── THE TRAY ───

function addDieToHandful(handful: DiceGroup[], faces: number): DiceGroup[] {
  const existing = handful.find(group => group.faces === faces);
  if (existing) return handful.map(group => (group.faces === faces ? { ...group, count: group.count + 1 } : group));
  return [...handful, { faces, count: 1 }];
}

// A button that opens the dice tray.
export function DiceButton() {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <SmallButton label="Dice" hint="Opens the dice tray" onPress={() => setIsOpen(true)} />
      {isOpen ? <DiceTray onClose={() => setIsOpen(false)} /> : null}
    </>
  );
}

// A handful of any dice plus a modifier, rolled straight or twice.
function DiceTray({ onClose }: { onClose: () => void }) {
  const palette = usePalette();
  const history = useAppStore(state => state.rollHistory);
  const [handful, setHandful] = useState<DiceGroup[]>([]);
  const [mod, setMod] = useState(0);
  const spec = getDockRollSpec(handful, mod);
  const roll = (mode: RollMode) => {
    if (spec) rollDice(spec, mode);
  };
  return (
    <ModalCard
      isVisible
      title="Dice"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Dis" isDisabled={!spec} hint="Roll with disadvantage" onPress={() => roll('dis')} />
          <SmallButton label="Adv" isDisabled={!spec} hint="Roll with advantage" onPress={() => roll('adv')} />
          <SmallButton label="Roll" isPrimary isDisabled={!spec} onPress={() => roll('normal')} />
        </>
      }
    >
      <View style={styles.dice}>
        {DICE_FACES.map(faces => (
          <SmallButton
            key={faces}
            label={`d${faces}`}
            accessibilityLabel={`Add a d${faces}`}
            onPress={() => setHandful(addDieToHandful(handful, faces))}
          />
        ))}
      </View>
      <View style={styles.handfulRow}>
        <Text style={[styles.formula, { color: palette.text }]}>{spec?.label ?? 'Pick some dice'}</Text>
        {handful.length ? <SmallButton label="Clear" onPress={() => setHandful([])} /> : null}
      </View>
      <Stepper
        label="Modifier"
        value={mod}
        canDown={mod > -30}
        canUp={mod < 30}
        onStep={delta => setMod(mod + delta)}
      />
      {history.length ? (
        <View style={styles.history}>
          <SheetNote text="Your last rolls" />
          {[...history].reverse().map((roll, i) => (
            <RollLine key={`${i}-${roll.total}-${roll.label}`} roll={roll} />
          ))}
        </View>
      ) : null}
    </ModalCard>
  );
}

// ─── SHOWING A ROLL ───

function getCritColor(palette: Palette, roll: Pick<Roll, 'dice'> & Partial<Roll>): string {
  const crit = getRollCritClass(roll);
  if (crit === 'crit') return palette.accent;
  if (crit === 'fumble') return palette.danger;
  return palette.text;
}

// One roll as a line: total, label, and how it came out.
export function RollLine({ roll }: { roll: Roll }) {
  const palette = usePalette();
  return (
    <View
      style={styles.line}
      accessible
      accessibilityLabel={`${roll.label}: ${roll.total}. ${formatRollDetailLine(roll)}`}
    >
      <Text style={[styles.lineTotal, { color: getCritColor(palette, roll) }]}>{roll.total}</Text>
      <View style={styles.lineText}>
        <Text style={{ color: palette.text, fontWeight: '600' }}>
          {roll.label}
          {roll.mode !== 'normal' ? ` · ${getRollModeLabel(roll.mode)}` : ''}
        </Text>
        <Text style={{ color: palette.textDim, fontSize: 12 }}>{formatRollDetailLine(roll)}</Text>
      </View>
    </View>
  );
}

// Your newest roll, shown for a few seconds over the screen; tap to put it away.
// Drawn once at the app's root.
export function RollCard() {
  const palette = usePalette();
  const newest = useAppStore(state => state.rollHistory.at(-1) ?? null);
  const [dismissed, setDismissed] = useState<Roll | null>(null);

  // Each new roll puts itself away after a while.
  useEffect(() => {
    if (!newest) return;
    const timer = setTimeout(() => setDismissed(newest), ROLL_CARD_MS);
    return () => clearTimeout(timer);
  }, [newest]);

  const shown = newest !== dismissed ? newest : null;
  if (!shown) return null;
  return (
    <View style={styles.cardHost} pointerEvents="box-none">
      <Pressable
        accessibilityRole="alert"
        accessibilityHint="Dismisses the roll"
        onPress={() => setDismissed(shown)}
        style={[styles.card, { backgroundColor: palette.panel, borderColor: palette.accent }]}
      >
        <Text style={[styles.cardTotal, { color: getCritColor(palette, shown) }]}>{shown.total}</Text>
        <Text style={[styles.cardLabel, { color: palette.text }]}>
          {shown.label}
          {shown.mode !== 'normal' ? ` · ${getRollModeLabel(shown.mode)}` : ''}
        </Text>
        <Text style={{ color: palette.textDim, textAlign: 'center' }}>{formatRollDetailLine(shown)}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  rollFill: { flexGrow: 1 },
  dice: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  handfulRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  formula: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
  history: { gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lineTotal: { fontSize: 22, fontWeight: '800', minWidth: 40, textAlign: 'center' },
  lineText: { flex: 1, gap: 2 },
  cardHost: { position: 'absolute', left: 0, right: 0, top: 60, alignItems: 'center' },
  card: {
    minWidth: 200,
    maxWidth: 340,
    borderWidth: 2,
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 18,
    alignItems: 'center',
    gap: 2,
  },
  cardTotal: { fontSize: 44, fontWeight: '800' },
  cardLabel: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
});
