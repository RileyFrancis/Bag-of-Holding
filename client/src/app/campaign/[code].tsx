// ─── campaign/[code].tsx ───
// One campaign, seated: the character (yours, or the member you opened), the
// party, the chat and the shops. Opening the route never joins the campaign: it
// shows the table this device already sits at, or offers to enter it.
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CampaignSettingsCard, JoinCampaignCard } from '@/components/campaign-forms';
import { enterCampaignWithPrompts } from '@/components/campaign-list';
import { CharacterSheet } from '@/components/character-sheet';
import { ChatView } from '@/components/chat-view';
import { DiceButton } from '@/components/dice-roller';
import { FormButton, FormMessage } from '@/components/form-controls';
import { PartyRoster } from '@/components/party-roster';
import { ChoiceChip, SmallButton } from '@/components/sheet-controls';
import { ShopsView } from '@/components/shop-view';
import { getCampaignDisplayName, getViewingBannerText } from '@/core/party.ts';
import { useAppStore, type CharacterView } from '@/state/app-store';
import { leavePartySession, returnToOwnSheet } from '@/state/party-session';
import { usePalette } from '@/theme/palette';
import { confirmAction } from '@/ui/confirm';
import { requireAccount } from '@/ui/require-account';

type TableTab = 'sheet' | 'party' | 'chat' | 'shops';

const VIEW_LABELS: Record<CharacterView, string> = {
  inventory: 'inventory',
  sheet: 'character sheet',
  spells: 'spells',
};

function goHome(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

// The campaign route, keyed by the party code.
export default function CampaignScreen() {
  const { code: rawCode } = useLocalSearchParams<{ code: string }>();
  const code = String(rawCode ?? '').toUpperCase();
  const isLoaded = useAppStore(state => state.isLoaded && state.auth.ready);
  const isSeatedHere = useAppStore(state => state.party.active && state.party.code === code);
  if (!isLoaded) return <TableMessage title="Loading…" />;
  if (!isSeatedHere) return <NotSeated code={code} />;
  return <CampaignTable code={code} />;
}

function TableMessage({ title, children }: { title: string; children?: ReactNode }) {
  const palette = usePalette();
  return (
    <SafeAreaView style={[styles.centered, { backgroundColor: palette.bg }]}>
      <View style={[styles.panel, { backgroundColor: palette.panel, borderColor: palette.border2 }]}>
        <Text style={[styles.title, { color: palette.accent }]} accessibilityRole="header">
          {title}
        </Text>
        {children}
        <FormButton label="Back home" onPress={() => router.replace('/home')} />
      </View>
    </SafeAreaView>
  );
}

// Not at this table: enter it if bookmarked, else join with its code.
function NotSeated({ code }: { code: string }) {
  const isBookmarked = useAppStore(state => !!state.campaigns[code]);
  const name = useAppStore(state => getCampaignDisplayName(state, code));
  const [isJoining, setIsJoining] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const enter = () =>
    requireAccount('Campaigns need an account.', () => {
      setIsBusy(true);
      void enterCampaignWithPrompts(code, false).finally(() => setIsBusy(false));
    });

  return (
    <TableMessage title={isBookmarked ? name : `Campaign ${code}`}>
      <FormMessage text={isBookmarked ? 'You aren’t at this table right now.' : 'You aren’t part of this campaign.'} />
      {isBookmarked ? (
        <FormButton
          label={isBusy ? 'Entering…' : 'Enter campaign'}
          variant="primary"
          isDisabled={isBusy}
          onPress={enter}
        />
      ) : (
        <FormButton
          label="Join with this code"
          variant="primary"
          onPress={() => requireAccount('Joining a campaign needs an account.', () => setIsJoining(true))}
        />
      )}
      {isJoining ? (
        <JoinCampaignCard initialCode={code} onClose={() => setIsJoining(false)} onJoined={() => {}} />
      ) : null}
    </TableMessage>
  );
}

// ─── AT THE TABLE ───

function CampaignTable({ code }: { code: string }) {
  const palette = usePalette();
  const party = useAppStore(state => state.party);
  const characterView = useAppStore(state => state.characterView);
  const isGm = party.role === 'gm';
  const hasSheet = !isGm || party.viewingPlayerId !== null;
  const [tab, setTab] = useState<TableTab>(isGm ? 'party' : 'sheet');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const shownTab = tab === 'sheet' && !hasSheet ? 'party' : tab;

  const leave = async () => {
    const message =
      'Leave this session?\n\nYou keep your seat in the campaign: it is on your home screen, and opening it puts you straight back in.';
    if (!(await confirmAction(message, 'Leave'))) return;
    leavePartySession();
    router.replace('/home');
  };
  const closeMember = () => {
    returnToOwnSheet();
    if (isGm) setTab('party');
  };

  const tabs = <TableTabs tab={shownTab} hasSheet={hasSheet} sheetLabel={getSheetTabLabel(party)} onSelect={setTab} />;
  const bannerText = getViewingBannerText(party, VIEW_LABELS[characterView]);
  const banner = bannerText ? (
    <View style={[styles.viewing, { backgroundColor: palette.accentSoft }]} accessibilityRole="alert">
      <Text style={[styles.viewingText, { color: palette.onAccent }]}>{bannerText}</Text>
      <SmallButton label={isGm ? 'Done' : 'Back to mine'} onPress={closeMember} />
    </View>
  ) : null;

  if (shownTab === 'sheet') {
    return (
      <CharacterSheet
        onBack={goHome}
        backLabel="Home"
        banner={
          <>
            {tabs}
            {banner}
          </>
        }
      />
    );
  }

  return (
    <SafeAreaView style={[styles.ground, { backgroundColor: palette.bg }]}>
      <View style={[styles.header, { backgroundColor: palette.panel, borderBottomColor: palette.border2 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Home" hitSlop={10} onPress={goHome}>
          <Text style={[styles.back, { color: palette.accent }]}>‹</Text>
        </Pressable>
        <View style={styles.headText}>
          <Text style={[styles.name, { color: palette.text }]} numberOfLines={1} accessibilityRole="header">
            {party.campaignName || 'Campaign'}
          </Text>
          <Text
            selectable
            style={{ color: palette.textDim, fontSize: 12 }}
          >{`Code ${code}${isGm ? ' · Game Master' : ''}`}</Text>
        </View>
        <DiceButton />
        {isGm ? <SmallButton label="Settings" onPress={() => setIsSettingsOpen(true)} /> : null}
        <SmallButton label="Leave" hint="Leaves this session; your seat is kept" onPress={() => void leave()} />
      </View>
      {tabs}
      {banner}
      {shownTab === 'party' ? (
        <ScrollView contentContainerStyle={styles.scroll}>
          <PartyRoster onOpenSheet={() => setTab('sheet')} />
        </ScrollView>
      ) : null}
      {shownTab === 'chat' ? <ChatView /> : null}
      {shownTab === 'shops' ? <ShopsView /> : null}
      {isSettingsOpen ? <CampaignSettingsCard code={code} onClose={() => setIsSettingsOpen(false)} /> : null}
    </SafeAreaView>
  );
}

function getSheetTabLabel(party: ReturnType<typeof useAppStore.getState>['party']): string {
  if (party.viewingPlayerId === null) return 'My character';
  const member = party.players[party.viewingPlayerId];
  return (member?.character as { name?: string } | undefined)?.name || member?.name || 'Character';
}

type TableTabsProps = { tab: TableTab; hasSheet: boolean; sheetLabel: string; onSelect: (tab: TableTab) => void };

function TableTabs({ tab, hasSheet, sheetLabel, onSelect }: TableTabsProps) {
  const palette = usePalette();
  const unread = useAppStore(state => state.chatBubbles.length);
  return (
    <View
      style={[styles.tabs, { backgroundColor: palette.panel, borderBottomColor: palette.border }]}
      accessibilityRole="tablist"
    >
      {hasSheet ? (
        <ChoiceChip label={sheetLabel} isSelected={tab === 'sheet'} onPress={() => onSelect('sheet')} />
      ) : null}
      <ChoiceChip label="Party" isSelected={tab === 'party'} onPress={() => onSelect('party')} />
      <ChoiceChip
        label={unread && tab !== 'chat' ? 'Chat •' : 'Chat'}
        isSelected={tab === 'chat'}
        onPress={() => onSelect('chat')}
      />
      <ChoiceChip label="Shops" isSelected={tab === 'shops'} onPress={() => onSelect('shops')} />
    </View>
  );
}

const styles = StyleSheet.create({
  ground: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  panel: { width: '100%', maxWidth: 480, padding: 24, borderWidth: 1, borderRadius: 6, gap: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  back: { fontSize: 30, fontWeight: '700', paddingHorizontal: 4 },
  headText: { flex: 1 },
  name: { fontSize: 19, fontWeight: '700' },
  tabs: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  viewing: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 6 },
  viewingText: { flex: 1, fontWeight: '600' },
  scroll: { alignItems: 'center', padding: 12 },
});
