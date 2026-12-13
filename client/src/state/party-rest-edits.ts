// ─── party-rest-edits.ts ───
// The party's shared long rest at `parties/<code>/rest`: asking, voting, the GM's
// call, pledging camp food, and acting on the outcome when this client watched it
// happen. Ported from the party half of the root rest.js; the transactions'
// bodies are in core/party-rest.ts.
import { getAccountDisplayName } from '@/core/account.ts';
import { getActiveCampaignSettings } from '@/core/homebrew-access.ts';
import {
  answerLongRest,
  createLongRestRequest,
  finishLongRest,
  getActiveLongRest,
  getLongRestAcceptance,
  getLongRestOutcome,
  getPledgeItems,
  pledgeSupplies,
  readPartyRest,
  type PledgeItem,
  type SeenLongRest,
} from '@/core/party-rest.ts';
import { getCampSuppliesPerCharacter } from '@/core/rest.ts';
import { getFirebase } from '@/firebase/firebase-app';
import { createPushId, getServerTimestamp, setPath, transactPath, updatePath } from '@/firebase/party-database';
import { showNotice } from '@/ui/confirm';

import { useAppStore, type AppStore } from './app-store';
import { applyLongRest } from './character-edits';

const REST_NOTICE_MS = 4000; // how long an outcome notice stays up

// The request as last seen; undefined before the campaign's first rest snapshot.
let lastSeenLongRest: SeenLongRest | undefined;
let restNoticeTimer: ReturnType<typeof setTimeout> | undefined;

function getState(): AppStore {
  return useAppStore.getState();
}

function getRestPath(state: AppStore): string {
  return `parties/${state.party.code}/rest`;
}

function getAuthorName(state: AppStore): string {
  return getAccountDisplayName(state.auth.user) || state.party.playerName || 'Someone';
}

function getPerLongRest(state: AppStore): number {
  return getActiveCampaignSettings(state).shortRest.perLongRest;
}

function showFailure(prefix: string, error: unknown): void {
  showNotice(`${prefix}: ${String((error as Error)?.message ?? error)}`);
}

// Shows a rest's outcome for a few seconds.
export function showRestNotice(title: string, text: string): void {
  clearTimeout(restNoticeTimer);
  useAppStore.setState({ restNotice: { title, text } });
  restNoticeTimer = setTimeout(() => useAppStore.setState({ restNotice: null }), REST_NOTICE_MS);
}

// Takes the notice down before its time.
export function dismissRestNotice(): void {
  clearTimeout(restNoticeTimer);
  useAppStore.setState({ restNotice: null });
}

// ─── RECEIVING ───

// Takes in a rest snapshot, acting on a step this client watched: a reload into
// an old accepted request must not rest (or eat) again.
export function receivePartyRest(node: unknown): void {
  const rest = readPartyRest(node);
  const state = getState();
  const longRest = rest.longRest ?? null;
  const { seen, outcome } = getLongRestOutcome(
    lastSeenLongRest,
    longRest,
    state.party.playerId,
    state.party.role === 'player',
  );
  lastSeenLongRest = seen;
  useAppStore.setState({ partyRest: rest });

  if (outcome.kind === 'accepted') {
    if (outcome.isMember && longRest) {
      // Rest lands on your own character, never a sheet you are only looking at.
      returnToOwnSheetForRest();
      const pledge = longRest.supplies?.[state.party.playerId ?? ''];
      const food = pledge?.done ? getPledgeItems(pledge).map(({ templateId, count }) => ({ templateId, count })) : [];
      applyLongRest(food);
    }
    showRestNotice(
      'The party takes a long rest',
      outcome.isMember ? 'You wake rested.' : 'You kept watch while they slept.',
    );
  } else if (outcome.kind === 'declined') {
    showRestNotice(
      'No long rest',
      outcome.wasGathering
        ? 'The Game Master called off the long rest. Nobody’s food was used.'
        : 'The Game Master declined the long rest.',
    );
  } else if (outcome.kind === 'gatherSupplies') {
    returnToOwnSheetForRest(); // the food picker reads your own pack
  }
}

// Forgets the campaign's rest on leaving.
export function resetPartyRest(): void {
  lastSeenLongRest = undefined;
  useAppStore.setState({ partyRest: {}, restPeekId: null });
}

let returnToOwnSheetForRest: () => void = () => {};

// How to put the player's own sheet back on screen; party-session.ts sets it, since
// it imports this file.
export function setReturnToOwnSheet(handler: () => void): void {
  returnToOwnSheetForRest = handler;
}

// ─── ASKING AND ANSWERING ───

// Asks the party for a long rest; a player's asking is their own vote to rest.
// While a vote is open, a GM asking again opens the decision early.
export function requestPartyLongRest(): void {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !state.party.active || !state.party.code) return;
  const active = getActiveLongRest(state.partyRest);
  if (active) {
    if (state.party.role === 'gm' && active.status === 'voting') useAppStore.setState({ restPeekId: active.id });
    return;
  }
  const isGm = state.party.role === 'gm';
  const uid = isGm ? (state.auth.user?.uid ?? 'gm') : (state.party.playerId ?? '');
  const longRest = createLongRestRequest(
    createPushId(firebase.db),
    { uid, name: getAuthorName(state), isGm },
    getServerTimestamp(),
  );
  setPath(firebase.db, `${getRestPath(state)}/longRest`, longRest).catch(error =>
    showFailure('Could not ask for a long rest', error),
  );
}

// One player's answer. A transaction, so an answer to a request just replaced or
// decided is dropped rather than landing on the wrong one.
export function answerPartyLongRest(requestId: string, wantsRest: boolean): void {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !state.party.code || !state.party.playerId) return;
  const uid = state.party.playerId;
  const name = getAuthorName(state);
  transactPath(firebase.db, `${getRestPath(state)}/longRest`, current =>
    answerLongRest(current, requestId, uid, name, wantsRest),
  ).catch(error => showFailure('Could not send your answer', error));
}

// Ends a request either way; accepting refills the party's short rests.
export function finishPartyLongRest(requestId: string, isAccepted: boolean): void {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !state.party.code) return;
  const perLongRest = getPerLongRest(state);
  transactPath(firebase.db, getRestPath(state), current =>
    finishLongRest(current, requestId, isAccepted, perLongRest, Date.now()),
  ).catch(error => showFailure('Could not record your decision', error));
}

// The GM's answer to the vote. Accepting moves on to gathering camp supplies when
// the campaign needs them: a share for every character resting.
export function decidePartyLongRest(requestId: string, isAccepted: boolean): void {
  const firebase = getFirebase();
  const state = getState();
  const longRest = getActiveLongRest(state.partyRest);
  if (!firebase || !longRest || longRest.id !== requestId || longRest.status !== 'voting') return;
  if (state.party.role !== 'gm') return;
  useAppStore.setState({ restPeekId: null });
  if (!isAccepted) return finishPartyLongRest(requestId, false);
  const acceptance = getLongRestAcceptance(
    longRest,
    getCampSuppliesPerCharacter(getActiveCampaignSettings(state).longRest),
  );
  if (acceptance.kind === 'finish') return finishPartyLongRest(requestId, true);
  updatePath(firebase.db, getRestPath(state), {
    'longRest/status': 'supplies',
    'longRest/required': acceptance.required,
  }).catch(error => showFailure('Could not record your decision', error));
}

// Pledges this member's chosen food to the camp. When everyone is done with
// enough pledged, the same transaction accepts the rest.
export function pledgePartySupplies(requestId: string, items: PledgeItem[], total: number): void {
  const firebase = getFirebase();
  const state = getState();
  if (!firebase || !state.party.code || !state.party.playerId) return;
  const uid = state.party.playerId;
  const pledge = { name: getAuthorName(state), total, items, done: true };
  const perLongRest = getPerLongRest(state);
  transactPath(firebase.db, getRestPath(state), current =>
    pledgeSupplies(current, requestId, uid, pledge, perLongRest, Date.now()),
  ).catch(error => showFailure('Could not pledge your supplies', error));
}
