// ─── party-rest.ts ───
// The party's rests, ported from the root rest.js. `parties/<code>/rest` holds
//   { shortRestsLeft, longRest: { id, byUid, byName, at, status, responses,
//     required, supplies, decidedAt } }
// `status` runs 'voting' → 'supplies' → 'accepted', or ends 'declined' from either.
// `responses` maps a player's uid to { name, rest }; those resting are its members.
// `supplies` maps a member's uid to their pledge { name, total, items, done }; the
// food leaves inventories only once the rest is accepted. Every write here is a
// transaction body, so an answer to a request just replaced is dropped.
import type { PartyMember } from './app-state.ts';
import { asRecord } from './untyped.ts';

export type LongRestStatus = 'voting' | 'supplies' | 'accepted' | 'declined';

export type RestResponse = { name: string; rest: boolean };

export type PledgeItem = { templateId: string; name: string; count: number; spoiled: boolean };

export type SupplyPledge = { name: string; total: number; items: PledgeItem[]; done: boolean };

export type LongRest = {
  id: string;
  byUid: string;
  byName: string;
  at: unknown;
  status: LongRestStatus;
  responses?: Record<string, RestResponse>;
  required?: number;
  supplies?: Record<string, SupplyPledge>;
  decidedAt?: number;
};

export type PartyRest = { shortRestsLeft?: number; longRest?: LongRest | null };

// ─── READING ───

// The rest node, or an empty one.
export function readPartyRest(node: unknown): PartyRest {
  return asRecord(node) as PartyRest;
}

// The request still open (voting or gathering supplies), or null.
export function getActiveLongRest(rest: PartyRest): LongRest | null {
  const longRest = rest.longRest;
  return longRest?.status === 'voting' || longRest?.status === 'supplies' ? longRest : null;
}

// The party's short rests left, clamped to the allowance (the GM may have lowered it).
export function getPartyShortRestsLeft(rest: PartyRest, perLongRest: number): number {
  const left = Number(rest.shortRestsLeft);
  return Number.isFinite(left) ? Math.max(0, Math.min(perLongRest, left)) : perLongRest;
}

// Whether you chose to rest in this request.
export function isLongRestMember(longRest: LongRest | null | undefined, uid: string | null): boolean {
  return !!uid && !!longRest?.responses?.[uid]?.rest;
}

// A member's name as the table knows them: their character's, else their seat's.
export function getRestMemberName(players: Record<string, PartyMember>, uid: string, fallback?: string): string {
  const member = players?.[uid];
  return (asRecord(member?.character).name as string) || member?.name || fallback || 'Someone';
}

export type LongRestTally = { resting: string[]; notResting: string[]; waiting: string[] };

// Who answered, split by their answer, and who still owes one. An offline player
// isn't waited on unless they already voted.
export function getLongRestTally(
  longRest: LongRest,
  players: Record<string, PartyMember>,
  isOnline: (member: PartyMember) => boolean,
): LongRestTally {
  const responses = longRest.responses ?? {};
  const tally: LongRestTally = { resting: [], notResting: [], waiting: [] };
  Object.entries(responses).forEach(([uid, response]) => {
    (response?.rest ? tally.resting : tally.notResting).push(getRestMemberName(players, uid, response?.name));
  });
  Object.entries(players ?? {}).forEach(([uid, member]) => {
    if (!responses[uid] && isOnline(member)) tally.waiting.push(getRestMemberName(players, uid, member?.name));
  });
  return tally;
}

// The food in a pledge, without empty lines.
export function getPledgeItems(pledge: SupplyPledge | null | undefined): PledgeItem[] {
  const raw: unknown = pledge?.items;
  const items = (Array.isArray(raw) ? raw : Object.values(raw ?? {})) as PledgeItem[];
  return items.filter(item => item && item.count > 0);
}

// The uids of everyone resting, and of those done pledging.
export function getSupplyMembers(longRest: LongRest): { members: string[]; done: string[] } {
  const members = Object.entries(longRest.responses ?? {})
    .filter(([, response]) => response?.rest)
    .map(([uid]) => uid);
  return { members, done: members.filter(uid => longRest.supplies?.[uid]?.done) };
}

// The supplies pledged so far, by members who are done.
export function getPledgedTotal(longRest: LongRest): number {
  return Object.values(longRest.supplies ?? {}).reduce(
    (sum, pledge) => sum + (pledge?.done ? Number(pledge.total) || 0 : 0),
    0,
  );
}

// ─── TRANSACTIONS ───
// Each returns the new value, or undefined to abort.

// Takes one short rest from the party's count.
export function claimShortRest(current: unknown, perLongRest: number): number | undefined {
  const left = Math.min(perLongRest, (current as number | null) ?? perLongRest);
  return left > 0 ? left - 1 : undefined;
}

// A new request. Asking is a vote to rest; a GM asks without resting.
export function createLongRestRequest(
  id: string,
  asker: { uid: string; name: string; isGm: boolean },
  at: unknown,
): LongRest {
  const longRest: LongRest = { id, byUid: asker.uid, byName: asker.name, at, status: 'voting' };
  if (!asker.isGm) longRest.responses = { [asker.uid]: { name: asker.name, rest: true } };
  return longRest;
}

// One player's answer to the vote.
export function answerLongRest(
  current: unknown,
  requestId: string,
  uid: string,
  name: string,
  wantsRest: boolean,
): LongRest | undefined {
  const longRest = current as LongRest | null;
  if (!longRest || longRest.id !== requestId || longRest.status !== 'voting') return undefined;
  return { ...longRest, responses: { ...(longRest.responses ?? {}), [uid]: { name, rest: wantsRest } } };
}

function closeLongRest(rest: PartyRest, isAccepted: boolean, perLongRest: number, now: number): PartyRest {
  const next: PartyRest = {
    ...rest,
    longRest: { ...(rest.longRest as LongRest), status: isAccepted ? 'accepted' : 'declined', decidedAt: now },
  };
  if (isAccepted) next.shortRestsLeft = perLongRest;
  return next;
}

// Ends an open request either way; accepting refills the party's short rests.
export function finishLongRest(
  current: unknown,
  requestId: string,
  isAccepted: boolean,
  perLongRest: number,
  now: number,
): PartyRest | undefined {
  const rest = current as PartyRest | null;
  const longRest = rest?.longRest;
  if (!rest || !longRest || longRest.id !== requestId) return undefined;
  if (longRest.status !== 'voting' && longRest.status !== 'supplies') return undefined;
  return closeLongRest(rest, isAccepted, perLongRest, now);
}

// What the GM's acceptance does: straight to accepted when the camp needs nothing,
// else on to gathering `required` supplies (a share per resting character).
export function getLongRestAcceptance(
  longRest: LongRest,
  suppliesPerCharacter: number,
): { kind: 'finish' } | { kind: 'supplies'; required: number } {
  const memberCount = Object.values(longRest.responses ?? {}).filter(response => response?.rest).length;
  const required = suppliesPerCharacter * memberCount;
  return required ? { kind: 'supplies', required } : { kind: 'finish' };
}

// Pledges a member's food and marks them done. When everyone is done with enough
// pledged, the same write accepts the rest.
export function pledgeSupplies(
  current: unknown,
  requestId: string,
  uid: string,
  pledge: SupplyPledge,
  perLongRest: number,
  now: number,
): PartyRest | undefined {
  const rest = current as PartyRest | null;
  const longRest = rest?.longRest;
  if (!rest || !longRest || longRest.id !== requestId || longRest.status !== 'supplies') return undefined;
  const next: PartyRest = {
    ...rest,
    longRest: { ...longRest, supplies: { ...(longRest.supplies ?? {}), [uid]: pledge } },
  };
  const updated = next.longRest as LongRest;
  const { members, done } = getSupplyMembers(updated);
  if (done.length === members.length && getPledgedTotal(updated) >= (Number(updated.required) || 0)) {
    return closeLongRest(next, true, perLongRest, now);
  }
  return next;
}

// ─── WATCHING IT CHANGE ───

export type SeenLongRest = { id: string; status: LongRestStatus } | null;

export type LongRestOutcome =
  | { kind: 'none' }
  | { kind: 'gatherSupplies' }
  | { kind: 'accepted'; isMember: boolean }
  | { kind: 'declined'; wasGathering: boolean };

// What a new rest snapshot means for this client. An outcome is acted on only when
// this client watched the step happen: a reload into an old accepted request must
// not rest (or eat) again. `previous` is undefined before the first snapshot.
export function getLongRestOutcome(
  previous: SeenLongRest | undefined,
  longRest: LongRest | null,
  ownUid: string | null,
  isPlayer: boolean,
): { seen: SeenLongRest; outcome: LongRestOutcome } {
  const seen: SeenLongRest = longRest ? { id: longRest.id, status: longRest.status } : null;
  if (previous === undefined || !longRest || !previous) return { seen, outcome: { kind: 'none' } };
  if (previous.id !== longRest.id || previous.status === longRest.status) return { seen, outcome: { kind: 'none' } };
  const isMember = isPlayer && isLongRestMember(longRest, ownUid);
  if (longRest.status === 'supplies')
    return { seen, outcome: isMember ? { kind: 'gatherSupplies' } : { kind: 'none' } };
  if (longRest.status === 'accepted') return { seen, outcome: { kind: 'accepted', isMember } };
  if (longRest.status === 'declined') {
    return { seen, outcome: { kind: 'declined', wasGathering: previous.status === 'supplies' } };
  }
  return { seen, outcome: { kind: 'none' } };
}
