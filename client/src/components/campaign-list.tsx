// ─── campaign-list.tsx ───
// The home screen's campaigns: a card per bookmark, most recently played first,
// with create and join, and each card's menu (rename, settings, leave or delete).
// Ported from the root campaigns.js. Opening a card enters the campaign; a URL
// alone never does.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { CampaignBookmark } from '@/core/campaigns.ts';
import {
  getCampaignCardFooter,
  getCampaignDisplayName,
  getCampaignList,
  getLeaveCampaignMessage,
} from '@/core/party.ts';
import { useAppStore } from '@/state/app-store';
import { enterCampaign, forgetCampaignBookmark, leaveCampaign } from '@/state/party-session';
import { usePalette } from '@/theme/palette';
import { confirmAction, showNotice } from '@/ui/confirm';
import { requireAccount } from '@/ui/require-account';

import { CampaignSettingsCard, CreateCampaignCard, JoinCampaignCard, RenameCampaignCard } from './campaign-forms';
import { FormButton, FormMessage } from './form-controls';
import { ModalCard, SmallButton } from './sheet-controls';

type OpenCard = { kind: 'create' } | { kind: 'join' } | { kind: 'menu' | 'rename' | 'settings'; code: string };

// Enters a campaign, after asking to leave any other table, and resolves whether
// it did; says why when it can't. `shouldOpen` pushes the campaign's screen.
export async function enterCampaignWithPrompts(code: string, shouldOpen: boolean): Promise<boolean> {
  const state = useAppStore.getState();
  const liveCode = state.party.active ? state.party.code : null;
  if (liveCode && liveCode !== code) {
    const message = `Leave ${getCampaignDisplayName(state, liveCode)} and go to ${getCampaignDisplayName(state, code)}?`;
    if (!(await confirmAction(message, 'Leave'))) return false;
  }
  const result = await enterCampaign(code);
  if (result.isGone) {
    if (await confirmAction(`Campaign ${code} no longer exists.\n\nRemove it from your list?`, 'Remove')) {
      forgetCampaignBookmark(code);
    }
    return false;
  }
  if (result.error) {
    showNotice(result.error);
    return false;
  }
  if (shouldOpen) router.push({ pathname: '/campaign/[code]', params: { code } });
  return true;
}

// The Campaigns block of the home screen.
export function CampaignSection() {
  const palette = usePalette();
  const campaigns = useAppStore(state => state.campaigns);
  const liveCode = useAppStore(state => (state.party.active ? state.party.code : null));
  const [card, setCard] = useState<OpenCard | null>(null);
  const list = getCampaignList(campaigns);
  const close = () => setCard(null);

  const leave = async (code: string) => {
    close();
    const bookmark = campaigns[code];
    const name = getCampaignDisplayName(useAppStore.getState(), code);
    const isGm = bookmark?.role === 'gm';
    if (!(await confirmAction(getLeaveCampaignMessage(name, isGm), isGm ? 'Delete' : 'Leave'))) return;
    const note = await leaveCampaign(code);
    if (note) showNotice(note);
  };
  const menuCode = card?.kind === 'menu' ? card.code : null;
  const menuBookmark = menuCode ? campaigns[menuCode] : null;

  return (
    <View style={styles.block}>
      <View style={styles.head}>
        <Text style={[styles.heading, { color: palette.accent }]} accessibilityRole="header">
          Your Campaigns
        </Text>
        <View style={styles.actions}>
          <SmallButton
            label="Join"
            onPress={() => requireAccount('Joining a campaign needs an account.', () => setCard({ kind: 'join' }))}
          />
          <SmallButton
            label="+ New Campaign"
            isPrimary
            onPress={() => requireAccount('Running a campaign needs an account.', () => setCard({ kind: 'create' }))}
          />
        </View>
      </View>
      {list.length ? null : (
        <FormMessage text="No campaigns yet. Join one with a code from your Game Master, or start your own." />
      )}
      <View style={styles.cards}>
        {list.map(bookmark => (
          <CampaignCard
            key={bookmark.code}
            bookmark={bookmark}
            isLive={bookmark.code === liveCode}
            onMenu={() => setCard({ kind: 'menu', code: bookmark.code })}
          />
        ))}
      </View>

      {card?.kind === 'create' ? <CreateCampaignCard onClose={close} /> : null}
      {card?.kind === 'join' ? <JoinCampaignCard onClose={close} /> : null}
      {card?.kind === 'rename' ? <RenameCampaignCard code={card.code} onClose={close} /> : null}
      {card?.kind === 'settings' ? <CampaignSettingsCard code={card.code} onClose={close} /> : null}
      <ModalCard
        isVisible={!!menuBookmark}
        title={menuBookmark?.name || menuCode || ''}
        onClose={close}
        footer={<SmallButton label="Cancel" onPress={close} />}
      >
        {menuBookmark?.role === 'gm' ? (
          <>
            <FormButton label="Rename" onPress={() => menuCode && setCard({ kind: 'rename', code: menuCode })} />
            <FormButton
              label="Campaign settings"
              onPress={() => menuCode && setCard({ kind: 'settings', code: menuCode })}
            />
          </>
        ) : null}
        <FormButton
          label={menuBookmark?.role === 'gm' ? 'Delete campaign' : 'Leave campaign'}
          variant="danger"
          onPress={() => menuCode && void leave(menuCode)}
        />
      </ModalCard>
    </View>
  );
}

type CampaignCardProps = { bookmark: CampaignBookmark; isLive: boolean; onMenu: () => void };

function CampaignCard({ bookmark, isLive, onMenu }: CampaignCardProps) {
  const palette = usePalette();
  const characterName = useAppStore(state =>
    bookmark.characterId ? (state.characters[bookmark.characterId]?.character.name ?? '') : '',
  );
  const [now] = useState(() => Date.now());
  const roleText = bookmark.role === 'gm' ? 'Game Master' : characterName ? `Playing ${characterName}` : 'Player';
  const open = () =>
    requireAccount('Campaigns need an account.', () => {
      if (isLive) router.push({ pathname: '/campaign/[code]', params: { code: bookmark.code } });
      else void enterCampaignWithPrompts(bookmark.code, true);
    });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${bookmark.name || bookmark.code}, ${roleText}${isLive ? ', open now' : ''}`}
      onPress={open}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: palette.surface, borderColor: isLive ? palette.accent : palette.border },
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.cardHead}>
        <View style={styles.cardTitle}>
          <Text style={[styles.cardName, { color: palette.text }]} numberOfLines={1}>
            {bookmark.name || 'Untitled campaign'}
          </Text>
          <Text style={{ color: palette.textDim }}>{roleText}</Text>
        </View>
        {isLive ? (
          <Text style={[styles.badge, { color: palette.onAccent, backgroundColor: palette.accent }]}>Open</Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Options for ${bookmark.name || bookmark.code}`}
          hitSlop={10}
          onPress={onMenu}
          style={styles.menuButton}
        >
          <Text style={[styles.menuDots, { color: palette.textDim }]}>⋯</Text>
        </Pressable>
      </View>
      <Text style={{ color: palette.textDim, fontSize: 12 }}>
        {`Code ${bookmark.code}${bookmark.gmName && bookmark.role !== 'gm' ? ` · GM ${bookmark.gmName}` : ''}`}
      </Text>
      <Text style={{ color: palette.textDim, fontSize: 12 }}>{getCampaignCardFooter(bookmark, now)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  block: { gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  heading: { fontSize: 20, fontWeight: '700' },
  actions: { flexDirection: 'row', gap: 8 },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { flexGrow: 1, flexBasis: 280, maxWidth: 460, borderWidth: 1, borderRadius: 8, padding: 12, gap: 4 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { flex: 1 },
  cardName: { fontSize: 17, fontWeight: '700' },
  badge: {
    fontSize: 12,
    fontWeight: '700',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  menuButton: { paddingHorizontal: 6 },
  menuDots: { fontSize: 22, fontWeight: '700' },
  pressed: { opacity: 0.75 },
});
