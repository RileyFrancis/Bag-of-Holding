// ─── party-rest-prompt.tsx ───
// The party's long rest as it reaches each client: the vote, the GM's call with
// the tally, choosing camp food, and the outcome. Ported from the root rest.js
// prompt models. A vote or decision has no close button; only the notice does.
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { isSheetReadOnly } from '@/core/app-state.ts';
import { getActiveCampaignSettings } from '@/core/homebrew-access.ts';
import {
  getActiveLongRest,
  getLongRestTally,
  getPledgedTotal,
  getPledgeItems,
  getRestMemberName,
  getSupplyMembers,
  type LongRest,
} from '@/core/party-rest.ts';
import { isPlayerOnline } from '@/core/party.ts';
import { getCampSuppliesPerCharacter, getFoodDraftPicks, getFoodPicksTotal, getOwnFoodStock } from '@/core/rest.ts';
import { useAppStore, type AppStore } from '@/state/app-store';
import { getItemTemplates } from '@/state/game-data';
import {
  answerPartyLongRest,
  decidePartyLongRest,
  dismissRestNotice,
  finishPartyLongRest,
  pledgePartySupplies,
} from '@/state/party-rest-edits';
import { returnToOwnSheet } from '@/state/party-session';
import { usePalette } from '@/theme/palette';

import { FoodPicker, SuppliesBar } from './rest-panel';
import { ModalCard, SheetNote, SmallButton } from './sheet-controls';

type NameGroup = { label: string; names: string[]; tone: 'good' | 'bad' | 'waiting' };

// The rest card this client should see now, if any; drawn once at the app's root.
export function PartyRestPrompt() {
  const store = useAppStore();
  const longRest = store.party.active ? getActiveLongRest(store.partyRest) : null;
  const isGm = store.party.role === 'gm';
  const uid = store.party.playerId ?? '';

  if (longRest?.status === 'voting') {
    if (!isGm && !longRest.responses?.[uid]) return <VoteCard longRest={longRest} store={store} />;
    if (isGm) {
      const tally = getLongRestTally(longRest, store.party.players, member =>
        isPlayerOnline(member, store.presenceClock),
      );
      if (!tally.waiting.length || store.restPeekId === longRest.id) {
        return (
          <DecisionCard longRest={longRest} groups={getTallyGroups(tally)} hasResters={tally.resting.length > 0} />
        );
      }
    }
  }
  if (longRest?.status === 'supplies') {
    if (isGm) return <GmSuppliesCard longRest={longRest} store={store} />;
    if (longRest.responses?.[uid]?.rest) return <MemberSuppliesCard longRest={longRest} store={store} />;
  }
  if (store.restNotice) {
    return (
      <ModalCard
        isVisible
        title={store.restNotice.title}
        onClose={dismissRestNotice}
        footer={<SmallButton label="OK" isPrimary onPress={dismissRestNotice} />}
      >
        <SheetNote text={store.restNotice.text} />
      </ModalCard>
    );
  }
  return null;
}

function getTallyGroups(tally: { resting: string[]; notResting: string[]; waiting: string[] }): NameGroup[] {
  const groups: NameGroup[] = [
    { label: 'Resting', names: tally.resting, tone: 'good' },
    { label: 'Not resting', names: tally.notResting, tone: 'bad' },
    { label: 'Still deciding', names: tally.waiting, tone: 'waiting' },
  ];
  return groups.filter(group => group.names.length);
}

// A vote or decision is never dismissed by the veil or Back; it waits for an answer.
const stayOpen = () => {};

function VoteCard({ longRest, store }: { longRest: LongRest; store: AppStore }) {
  const asker = getRestMemberName(store.party.players, longRest.byUid, longRest.byName);
  return (
    <ModalCard
      isVisible
      title="Long rest?"
      onClose={stayOpen}
      footer={
        <>
          <SmallButton label="Keep going" onPress={() => answerPartyLongRest(longRest.id, false)} />
          <SmallButton label="Rest" isPrimary onPress={() => answerPartyLongRest(longRest.id, true)} />
        </>
      }
    >
      <SheetNote text={`${asker} wants the party to take a long rest.`} />
    </ModalCard>
  );
}

function DecisionCard({
  longRest,
  groups,
  hasResters,
}: {
  longRest: LongRest;
  groups: NameGroup[];
  hasResters: boolean;
}) {
  return (
    <ModalCard
      isVisible
      title="Long rest request"
      onClose={stayOpen}
      footer={
        <>
          <SmallButton label="Decline" onPress={() => decidePartyLongRest(longRest.id, false)} />
          <SmallButton
            label="Accept"
            isPrimary
            isDisabled={!hasResters}
            onPress={() => decidePartyLongRest(longRest.id, true)}
          />
        </>
      }
    >
      <SheetNote
        text={
          hasResters ? 'The party wants to take a long rest, including the following players.' : 'Nobody chose to rest.'
        }
      />
      <NameGroups groups={groups} />
    </ModalCard>
  );
}

function GmSuppliesCard({ longRest, store }: { longRest: LongRest; store: AppStore }) {
  const { members, done } = getSupplyMembers(longRest);
  const required = Number(longRest.required) || 0;
  const pledged = getPledgedTotal(longRest);
  const nameOf = (id: string) => getRestMemberName(store.party.players, id);
  const groups: NameGroup[] = [
    { label: 'Done', names: done.map(nameOf), tone: 'good' as const },
    { label: 'Still choosing', names: members.filter(m => !done.includes(m)).map(nameOf), tone: 'waiting' as const },
  ].filter(group => group.names.length);
  return (
    <ModalCard
      isVisible
      title="Camp supplies"
      onClose={stayOpen}
      footer={
        <>
          <SmallButton label="Call it off" onPress={() => finishPartyLongRest(longRest.id, false)} />
          <SmallButton label="Rest anyway" isPrimary onPress={() => finishPartyLongRest(longRest.id, true)} />
        </>
      }
    >
      <SheetNote
        text={
          done.length === members.length && pledged < required
            ? 'Everyone has chosen, and the camp is short.'
            : 'The party is choosing food for the camp.'
        }
      />
      <SuppliesBar total={pledged} required={required} hasSpoiled={hasSpoiledPledge(longRest)} />
      <NameGroups groups={groups} />
    </ModalCard>
  );
}

function hasSpoiledPledge(longRest: LongRest): boolean {
  return Object.values(longRest.supplies ?? {}).some(p => p?.done && getPledgeItems(p).some(item => item.spoiled));
}

function MemberSuppliesCard({ longRest, store }: { longRest: LongRest; store: AppStore }) {
  const [counts, setCounts] = useState<Record<string, number>>({});
  const uid = store.party.playerId ?? '';
  const { members, done } = getSupplyMembers(longRest);
  const required = Number(longRest.required) || 0;
  const pledged = getPledgedTotal(longRest);
  const stock = getOwnFoodStock(store.instances, store.equipped, getItemTemplates(store.db));
  const picks = getFoodDraftPicks(stock, counts);
  const mine = getFoodPicksTotal(picks);
  const hasSpoiled = hasSpoiledPledge(longRest) || picks.some(p => p.isSpoiled);

  if (longRest.supplies?.[uid]?.done) {
    const waiting = members.filter(m => !done.includes(m)).map(m => getRestMemberName(store.party.players, m));
    return (
      <ModalCard isVisible title="Camp supplies" onClose={stayOpen}>
        <SheetNote text="Your food is pledged. Waiting for the rest of the party." />
        <SuppliesBar total={pledged} required={required} hasSpoiled={hasSpoiled} />
        <NameGroups groups={waiting.length ? [{ label: 'Still choosing', names: waiting, tone: 'waiting' }] : []} />
      </ModalCard>
    );
  }
  if (isSheetReadOnly(store)) {
    return (
      <ModalCard
        isVisible
        title="Camp supplies"
        onClose={stayOpen}
        footer={<SmallButton label="Return to my inventory" isPrimary onPress={returnToOwnSheet} />}
      >
        <SheetNote text="The long rest was accepted. Go back to your own inventory to choose food for the camp." />
      </ModalCard>
    );
  }

  const perCharacter = getCampSuppliesPerCharacter(getActiveCampaignSettings(store).longRest);
  const pledge = () => {
    const nameById = new Map(stock.map(row => [row.templateId, row.name]));
    const items = picks.map(p => ({
      templateId: p.templateId,
      name: nameById.get(p.templateId) ?? p.templateId,
      count: p.count,
      spoiled: p.isSpoiled,
    }));
    pledgePartySupplies(longRest.id, items, mine);
  };
  return (
    <ModalCard
      isVisible
      title="Camp supplies"
      onClose={stayOpen}
      footer={<SmallButton label={mine ? `Give ${mine} supplies` : 'Give nothing'} isPrimary onPress={pledge} />}
    >
      <SheetNote
        text={`The Game Master accepted the long rest. The camp needs ${perCharacter} supplies for each of the ${members.length} resting. Food you give is used up.`}
      />
      <SuppliesBar total={pledged + mine} required={required} hasSpoiled={hasSpoiled} />
      <FoodPicker stock={stock} counts={counts} onChangeCounts={setCounts} />
    </ModalCard>
  );
}

function NameGroups({ groups }: { groups: NameGroup[] }) {
  const palette = usePalette();
  const toneColor = { good: palette.accent, bad: palette.danger, waiting: palette.textDim };
  return (
    <View style={styles.groups}>
      {groups.map(group => (
        <View key={group.label} style={styles.group}>
          <Text style={[styles.groupLabel, { color: toneColor[group.tone] }]}>{group.label}</Text>
          <Text style={{ color: palette.text }}>{group.names.join(', ')}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  groups: { gap: 8 },
  group: { gap: 2 },
  groupLabel: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
});
