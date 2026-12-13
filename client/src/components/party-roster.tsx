// ─── party-roster.tsx ───
// The party tab: who sits at the table, who is online, what each carries, and the
// party's rest. A tap opens a member's sheet (the GM's to edit, a player's to
// read); the GM can remove a seat. Ported from the root party.js roster.
import { StyleSheet, Text, View, Pressable } from 'react-native';

import type { PartyMember } from '@/core/app-state.ts';
import { getActiveCampaignSettings } from '@/core/homebrew-access.ts';
import { getActiveLongRest, getPartyShortRestsLeft } from '@/core/party-rest.ts';
import { describeMemberLoad, describePartyCharacter, getMemberSheetName, isPlayerOnline } from '@/core/party.ts';
import { useAppStore } from '@/state/app-store';
import { getItemTemplates } from '@/state/game-data';
import { requestPartyLongRest } from '@/state/party-rest-edits';
import { kickPlayer, returnToOwnSheet, viewPartyMember } from '@/state/party-session';
import { usePalette } from '@/theme/palette';
import { confirmAction, showNotice } from '@/ui/confirm';

import { SheetNote, SheetSection, SmallButton } from './sheet-controls';

const BUILT_IN_TEMPLATES = getItemTemplates({});

// The roster, with a way into each member's sheet.
export function PartyRoster({ onOpenSheet }: { onOpenSheet: () => void }) {
  const party = useAppStore(state => state.party);
  const ownUid = useAppStore(state => state.auth.user?.uid ?? null);
  const gmName = useAppStore(state => (party.code ? state.campaigns[party.code]?.gmName : '') || 'Game Master');
  const presenceClock = useAppStore(state => state.presenceClock);
  const isGm = party.role === 'gm';
  const members = Object.entries(party.players).sort(([, a], [, b]) =>
    getMemberSheetName(a).localeCompare(getMemberSheetName(b)),
  );

  const open = (uid: string) => {
    if (uid === ownUid && !isGm) returnToOwnSheet();
    else viewPartyMember(uid);
    onOpenSheet();
  };
  const kick = async (uid: string, member: PartyMember) => {
    const name = member.name || getMemberSheetName(member);
    if (!(await confirmAction(`Remove ${name} from the campaign? Their character stays theirs.`, 'Remove'))) return;
    const error = await kickPlayer(uid);
    if (error) showNotice(error);
  };

  return (
    <View style={styles.page}>
      <SheetSection title="Party">
        <SheetNote text={`Game Master: ${isGm ? 'you' : gmName}`} />
        {members.length ? null : (
          <SheetNote
            text={
              isGm
                ? `Nobody has joined yet. Share the code ${party.code} with your players.`
                : 'Nobody else is here yet.'
            }
          />
        )}
        {members.map(([uid, member]) => (
          <MemberRow
            key={uid}
            member={member}
            isOwn={uid === ownUid}
            isOnline={isPlayerOnline(member, presenceClock)}
            isViewed={party.viewingPlayerId === uid}
            onOpen={() => open(uid)}
            onKick={isGm ? () => void kick(uid, member) : undefined}
          />
        ))}
      </SheetSection>
      <PartyRestStrip />
    </View>
  );
}

type MemberRowProps = {
  member: PartyMember;
  isOwn: boolean;
  isOnline: boolean;
  isViewed: boolean;
  onOpen: () => void;
  onKick?: () => void;
};

function MemberRow({ member, isOwn, isOnline, isViewed, onOpen, onKick }: MemberRowProps) {
  const palette = usePalette();
  const load = describeMemberLoad(member, BUILT_IN_TEMPLATES);
  const facts = describePartyCharacter(member.character);
  return (
    <View
      style={[
        styles.member,
        { borderColor: isViewed ? palette.accent : palette.border, backgroundColor: palette.surface },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${member.name}${isOwn ? ' (you)' : ''}, ${isOnline ? 'online' : 'offline'}. ${load}`}
        accessibilityHint="Opens their character"
        onPress={onOpen}
        style={({ pressed }) => [styles.memberMain, pressed && styles.pressed]}
      >
        <View style={[styles.dot, { backgroundColor: isOnline ? palette.encumbrance.ok : palette.border2 }]} />
        <View style={styles.memberText}>
          <Text style={[styles.memberName, { color: palette.text }]}>
            {member.name || 'Player'}
            {isOwn ? ' (you)' : ''}
          </Text>
          {load ? <Text style={{ color: palette.text }}>{load}</Text> : null}
          {facts ? <Text style={{ color: palette.textDim, fontSize: 12 }}>{facts}</Text> : null}
        </View>
      </Pressable>
      {onKick ? <SmallButton label="Remove" accessibilityLabel={`Remove ${member.name}`} onPress={onKick} /> : null}
    </View>
  );
}

// The party's short rests left, and asking for a long rest (a GM may call one).
function PartyRestStrip() {
  const state = useAppStore();
  const perLongRest = getActiveCampaignSettings(state).shortRest.perLongRest;
  const left = getPartyShortRestsLeft(state.partyRest, perLongRest);
  const longRest = getActiveLongRest(state.partyRest);
  const isGm = state.party.role === 'gm';
  let status = `${left} of ${perLongRest} short rests left before a long rest.`;
  if (longRest?.status === 'voting') status = 'The party is voting on a long rest.';
  if (longRest?.status === 'supplies') status = 'The party is gathering camp supplies.';
  return (
    <SheetSection title="Rest">
      <SheetNote text={status} />
      <SmallButton
        label={isGm && longRest?.status === 'voting' ? 'Decide the long rest' : 'Long rest'}
        isDisabled={!!longRest && !(isGm && longRest.status === 'voting')}
        hint="Asks the party for a long rest"
        onPress={requestPartyLongRest}
      />
    </SheetSection>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 760, gap: 12 },
  member: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 6, padding: 10 },
  memberMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  memberText: { flex: 1, gap: 2 },
  memberName: { fontSize: 15, fontWeight: '700' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  pressed: { opacity: 0.7 },
});
