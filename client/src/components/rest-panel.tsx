// ─── rest-panel.tsx ───
// Short and long rests, ported from the root rest.js: the short rests left (the
// party's shared count at a table), spending Hit Dice after one, and the solo long
// rest's camp food. At a table a long rest is asked of the party instead; its
// vote and the GM's call are party-rest-prompt.tsx.
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import type { CharacterMeta } from '@/core/character.ts';
import { getEffectiveHpMax } from '@/core/effects.ts';
import type { GameData } from '@/core/game-data.ts';
import { getActiveCampaignSettings } from '@/core/homebrew-access.ts';
import {
  getCampSuppliesPerCharacter,
  getFoodDraftPicks,
  getFoodPicksTotal,
  getHitDiceStatus,
  getOwnFoodStock,
  isAtFullHp,
  type FoodStockRow,
} from '@/core/rest.ts';
import { getAbilityModifier } from '@/core/sheet-rules.ts';
import { useAppStore } from '@/state/app-store';
import {
  getShortRestsLeftNow,
  isPartyRest,
  spendHitDice,
  takeShortRest,
  takeSoloLongRest,
} from '@/state/character-edits';
import { getItemTemplates } from '@/state/game-data';
import { requestPartyLongRest } from '@/state/party-rest-edits';
import { usePalette } from '@/theme/palette';

import { ModalCard, SheetNote, SheetSection, SmallButton, StatTile, Stepper } from './sheet-controls';

type RestCard =
  { kind: 'short' } | { kind: 'hitDice' } | { kind: 'long' } | { kind: 'notice'; title: string; text: string };

type RestPanelProps = { character: CharacterMeta; data: GameData };

// The Rest section: both buttons, and the card each opens.
export function RestPanel({ character, data }: RestPanelProps) {
  const store = useAppStore();
  const [card, setCard] = useState<RestCard | null>(null);
  const shortRestsLeft = getShortRestsLeftNow(store);
  const perLongRest = getActiveCampaignSettings(store).shortRest.perLongRest;
  const close = () => setCard(null);

  const confirmShortRest = async () => {
    setCard(null);
    const outcome = await takeShortRest();
    if (!outcome) return;
    setCard(outcome === 'hitDice' ? { kind: 'hitDice' } : { kind: 'notice', ...outcome });
  };
  const askLongRest = () => (isPartyRest(store) ? requestPartyLongRest() : setCard({ kind: 'long' }));

  return (
    <SheetSection title="Rest">
      <View style={styles.row}>
        <SmallButton
          label="Short rest"
          isDisabled={shortRestsLeft <= 0}
          hint={shortRestsLeft <= 0 ? 'No short rests left before a long rest' : undefined}
          onPress={() => setCard({ kind: 'short' })}
        />
        <SmallButton
          label="Long rest"
          hint={isPartyRest(store) ? 'Ask the party for a long rest' : undefined}
          onPress={askLongRest}
        />
        <SheetNote text={getShortRestsText(shortRestsLeft)} />
      </View>
      <ShortRestPips left={shortRestsLeft} total={perLongRest} />

      <ModalCard
        isVisible={card?.kind === 'short'}
        title="Take a short rest?"
        onClose={close}
        footer={
          <>
            <SmallButton label="Not now" onPress={close} />
            <SmallButton label="Rest" isPrimary onPress={() => void confirmShortRest()} />
          </>
        }
      >
        <SheetNote text={`${getShortRestsText(shortRestsLeft)} before your next long rest.`} />
      </ModalCard>

      {card?.kind === 'hitDice' ? <HitDiceCard character={character} data={data} onClose={close} /> : null}
      {card?.kind === 'long' ? (
        <LongRestCard
          onClose={close}
          onRested={() => setCard({ kind: 'notice', title: 'Long rest', text: 'You wake rested.' })}
        />
      ) : null}

      <ModalCard
        isVisible={card?.kind === 'notice'}
        title={card?.kind === 'notice' ? card.title : ''}
        onClose={close}
        footer={<SmallButton label="OK" isPrimary onPress={close} />}
      >
        <SheetNote text={card?.kind === 'notice' ? card.text : ''} />
      </ModalCard>
    </SheetSection>
  );
}

function getShortRestsText(left: number): string {
  if (left <= 0) return 'No short rests left';
  return left === 1 ? '1 short rest left' : `${left} short rests left`;
}

function ShortRestPips({ left, total }: { left: number; total: number }) {
  const palette = usePalette();
  if (total <= 0) return null;
  return (
    <View style={styles.pips} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[
            styles.pip,
            { borderColor: palette.accent, backgroundColor: i < left ? palette.accent : palette.field },
          ]}
        />
      ))}
    </View>
  );
}

// ─── HIT DICE ───

// After a short rest: spend Hit Dice to heal, as many rolls as you like.
function HitDiceCard({ character, data, onClose }: RestPanelProps & { onClose: () => void }) {
  const [count, setCount] = useState(1);
  const [healed, setHealed] = useState<number[]>([]);
  const status = getHitDiceStatus(character);
  const con = getAbilityModifier(character, data, 'con');
  const n = Math.min(count, Math.max(0, status.left));
  const canRoll = status.left > 0 && !isAtFullHp(character, data);
  const modifier = con * n ? `${con * n > 0 ? ' + ' : ' − '}${Math.abs(con * n)}` : '';

  const roll = () => {
    const gained = spendHitDice(n);
    if (gained === null) return;
    setHealed([...healed, gained]);
    setCount(Math.max(1, Math.min(count, status.left - n)));
  };

  return (
    <ModalCard
      isVisible
      title="Short rest"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Done" onPress={onClose} />
          <SmallButton
            label={n ? `Roll ${n}d${status.faces}${modifier}` : 'Roll'}
            isPrimary
            isDisabled={!canRoll}
            onPress={roll}
          />
        </>
      }
    >
      <SheetNote text="Spend Hit Dice to heal? Each die heals its roll plus your Constitution modifier. Roll as many times as you like." />
      <View style={styles.row}>
        <StatTile label="HP" value={`${character.hp?.current ?? 0} / ${getEffectiveHpMax(character, data)}`} />
        <StatTile label="Hit Dice" value={`${status.left} / ${status.max} d${status.faces}`} />
      </View>
      <Stepper
        label="Dice to roll"
        value={n}
        canDown={n > 1}
        canUp={n < status.left}
        onStep={delta => setCount(Math.max(1, Math.min(Math.max(1, status.left), count + delta)))}
      />
      {healed.length ? <SheetNote text={`Healed ${healed.map(h => `+${h}`).join(', ')}`} /> : null}
    </ModalCard>
  );
}

// ─── LONG REST ───

// The solo long rest: no vote and no GM, so the food picked is simply eaten.
function LongRestCard({ onClose, onRested }: { onClose: () => void; onRested: () => void }) {
  const store = useAppStore();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const required = getCampSuppliesPerCharacter(getActiveCampaignSettings(store).longRest);
  const stock = getOwnFoodStock(store.instances, store.equipped, getItemTemplates(store.db));
  const picks = getFoodDraftPicks(stock, counts);
  const total = getFoodPicksTotal(picks);
  const hasSpoiled = picks.some(p => p.isSpoiled);

  const rest = () => {
    takeSoloLongRest(picks.map(({ templateId, count }) => ({ templateId, count })));
    onRested();
  };

  return (
    <ModalCard
      isVisible
      title="Take a long rest?"
      onClose={onClose}
      footer={
        <>
          <SmallButton label="Not now" onPress={onClose} />
          <SmallButton label="Rest" isPrimary onPress={rest} />
        </>
      }
    >
      {required ? (
        <>
          <SuppliesBar total={total} required={required} hasSpoiled={hasSpoiled} />
          <FoodPicker stock={stock} counts={counts} onChangeCounts={setCounts} />
        </>
      ) : null}
    </ModalCard>
  );
}

type FoodPickerProps = {
  stock: FoodStockRow[];
  counts: Record<string, number>;
  onChangeCounts: (counts: Record<string, number>) => void;
};

// The food you carry, each with a stepper for how much goes to the camp.
export function FoodPicker({ stock, counts, onChangeCounts }: FoodPickerProps) {
  const palette = usePalette();
  if (!stock.length) return <SheetNote text="You aren’t carrying any food." />;
  return (
    <>
      {stock.map(row => {
        const n = Math.min(row.units, counts[row.templateId] ?? 0);
        return (
          <View key={row.templateId} style={[styles.food, { borderColor: palette.border }]}>
            <View style={styles.foodText}>
              <Text style={{ color: row.isSpoiled ? palette.spoiled : palette.text, fontWeight: '600' }}>
                {row.name}
              </Text>
              <Text style={{ color: palette.textDim, fontSize: 12 }}>{`${row.value} each · ${row.units} carried`}</Text>
            </View>
            <Stepper
              label={`How many ${row.name}`}
              value={n}
              canDown={n > 0}
              canUp={n < row.units}
              onStep={delta =>
                onChangeCounts({ ...counts, [row.templateId]: Math.max(0, Math.min(row.units, n + delta)) })
              }
            />
          </View>
        );
      })}
    </>
  );
}

// How far the picked food goes toward what the camp needs.
export function SuppliesBar({ total, required, hasSpoiled }: { total: number; required: number; hasSpoiled: boolean }) {
  const palette = usePalette();
  const ratio = required > 0 ? Math.min(1, total / required) : 1;
  const fill = hasSpoiled ? palette.spoiled : palette.accent;
  return (
    <View style={styles.supplies} accessibilityLabel={`Camp supplies: ${total} of ${required}`}>
      <View style={[styles.track, { backgroundColor: palette.field, borderColor: palette.border }]}>
        <View style={[styles.fill, { width: `${ratio * 100}%`, backgroundColor: fill }]} />
      </View>
      <View style={styles.supplyLabels}>
        <Text style={{ color: palette.text, fontWeight: '700' }}>{total}</Text>
        <Text style={{ color: palette.textDim }}>
          {total >= required ? 'Enough for the camp' : `${required - total} more needed`}
        </Text>
        <Text style={{ color: palette.text, fontWeight: '700' }}>{required}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  pips: { flexDirection: 'row', gap: 6 },
  pip: { width: 12, height: 12, borderRadius: 6, borderWidth: 1 },
  food: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, paddingTop: 8 },
  foodText: { flex: 1, gap: 2 },
  supplies: { gap: 4 },
  track: { height: 12, borderRadius: 6, borderWidth: 1, overflow: 'hidden' },
  fill: { height: '100%' },
  supplyLabels: { flexDirection: 'row', justifyContent: 'space-between' },
});
