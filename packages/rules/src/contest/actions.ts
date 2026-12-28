import { z } from 'zod';
import { TICKS_PER_MONTH } from '../clock/constants';
import { auctionLot, auctionPay, nextAuctionBid, placeAuctionBid, resourceTermsDenied } from '../auction/resource';
import { UNIQUE_MIN_POINTS, uniqueBidDenied, uniqueNextBid } from '../auction/unique';
import {
  heldUniques,
  leadingBid,
  leadingSameSlot,
  openUniqueAuction,
  placeUniqueBid,
  UNIQUE_CLOSE_ROOM,
  uniqueItem,
  uniqueTaken,
} from '../auction/uniqueSale';
import { availableEquipmentTools } from '../equipment/config';
import { developmentCost } from '../commands/developmentCost';
import { lineageActive } from '../lineage/eligibility';
import { cloneWorld } from '../model/clone';
import type { DeepReadonly, WorldState, WorldView } from '../model/world';
import {
  ADMIN_TOURNAMENT_EVENT,
  addTournamentBet,
  cancelTournament,
  joinTournament,
  openTournament,
  tournamentBetTargets,
} from '../tournament/season';
import { CONTEST_MAX, contestId, contestQuantity } from './config';
import { contestEffects, type ContestEffects } from './effects';
import { isPayee } from './purse';
import { AUCTION_KINDS, TOURNAMENT_SIZE, type NationBettingState } from './state';
import { number, RESOURCE_NAMES } from './text';

export const CONTEST_INPUT_KINDS = [
  'tournament.join',
  'tournament.auto',
  'tournament.bet',
  'tournament.start',
  'tournament.cancel',
  'betting.place',
  'auction.open',
  'auction.bid',
  'auction.unique',
] as const;
export type ContestInputKindKey = (typeof CONTEST_INPUT_KINDS)[number];
export const isContestInputKind = (kind: string): kind is ContestInputKindKey =>
  CONTEST_INPUT_KINDS.some((key) => key === kind);
/** 관리자가 장수 없이 보내는 입력이다. */
export const CONTEST_ADMIN_KINDS: readonly ContestInputKindKey[] = ['tournament.start', 'tournament.cancel'];

export const contestPayloadSchemas = {
  'tournament.join': z.strictObject({ seq: contestId }),
  'tournament.auto': z.strictObject({ enabled: z.boolean() }),
  'tournament.bet': z.strictObject({ seq: contestId, targetId: contestId, amount: contestId }),
  'tournament.start': z.strictObject({}),
  'tournament.cancel': z.strictObject({ seq: z.number().int().positive() }),
  'betting.place': z.strictObject({
    bettingId: contestId,
    selection: z.array(contestQuantity).min(1).max(100),
    amount: contestId,
  }),
  'auction.open': z.strictObject({
    kind: z.enum(AUCTION_KINDS),
    amount: contestId,
    turns: contestId,
    startBid: contestId,
    finishBid: contestId,
  }),
  // extend는 유니크 경매만 쓴다. 1순위로 끝날 때 마감을 한 번 미뤄 달라는 뜻이다.
  'auction.bid': z.strictObject({ auctionId: contestId, amount: contestId, extend: z.boolean().optional() }),
  'auction.unique': z.strictObject({ itemKey: z.string().min(1).max(100), amount: contestId }),
} as const;
export type ContestPayload<K extends ContestInputKindKey> = z.infer<(typeof contestPayloadSchemas)[K]>;
/** targetId는 대회, 내기, 경매 번호다. 자동 신청 설정은 장수 번호다. */
export const contestResultSchema = z.strictObject({ targetId: contestId, tick: contestQuantity });
export type ContestResult = z.infer<typeof contestResultSchema>;
export const contestRejectionSchema = z.strictObject({ code: z.string().min(1), message: z.string().min(1) });

export type ContestFailure = { ok: false; code: string; message: string };
export type ContestCheck = { ok: true } | ContestFailure;
const fail = (code: string, message: string): ContestFailure => ({ ok: false, code, message });
const OK: ContestCheck = { ok: true };

function openCheck(world: WorldView): ContestCheck {
  if (!world.contest) return fail('FEATURE_DISABLED', '이 월드에서 켜지 않은 기능입니다.');
  return world.contest.closed ? fail('WORLD_CLOSED', '끝난 월드입니다.') : OK;
}
export function checkContestActor(world: WorldView, actorId: number, tick: number): ContestCheck {
  const open = openCheck(world);
  if (!open.ok) return open;
  if (!world.generals[actorId]) return fail('NO_GENERAL', '장수가 없습니다.');
  return lineageActive(world, actorId, tick) ? OK : fail('GENERAL_INACTIVE', '활동 중인 장수가 아닙니다.');
}

export function checkTournamentJoin(world: WorldView, actorId: number, tick: number, seq?: number): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  const { open } = world.contest!.tournament;
  if (!open || open.stage !== 1 || tick >= open.baseTick || (seq !== undefined && seq !== open.seq))
    return fail('TOURNAMENT_CLOSED', '참가 신청 기간이 아닙니다.');
  if (open.participants.some((row) => row.id === actorId)) return fail('ALREADY_ENTERED', '이미 참가했습니다.');
  if (open.participants.length >= TOURNAMENT_SIZE) return fail('TOURNAMENT_FULL', '참가 인원이 가득 찼습니다.');
  return world.generals[actorId]!.gold < developmentCost(world, tick) ? fail('NO_RESOURCE', '금이 부족합니다.') : OK;
}

/** 한도는 사람마다 센다. 장수를 바꿔도 한도가 새로 생기지 않는다. */
export const tournamentStaked = (world: WorldView, actorId: number): number => {
  const userId = world.generals[actorId]?.userId ?? null;
  return (world.contest?.tournament.open?.bets ?? []).reduce(
    (sum, row) => sum + ((userId === null ? row.generalId === actorId : row.userId === userId) ? row.amount : 0),
    0,
  );
};
/** 지금 더 걸 수 있는 금이다. */
export function tournamentBetRemaining(world: WorldView, actorId: number): number {
  const rules = world.contest!.config.tournament.bet;
  const gold = world.generals[actorId]?.gold ?? 0;
  return Math.max(0, Math.min(rules.max - tournamentStaked(world, actorId), gold - rules.keepGold));
}
/** 대상과 금액 없이 부르면 최소 금액을 걸 수 있는 처지인지 본다. */
export function checkTournamentBet(
  world: WorldView,
  actorId: number,
  tick: number,
  input: { seq?: number; targetId?: number; amount?: number } = {},
): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  const { config, tournament } = world.contest!;
  const { open } = tournament;
  const rules = config.tournament.bet;
  if (!open || open.stage !== 6 || (input.seq !== undefined && input.seq !== open.seq))
    return fail('BETTING_CLOSED', '베팅 기간이 아닙니다.');
  if (tick >= open.baseTick) return fail('BETTING_CLOSED', '베팅이 마감되었습니다.');
  if (input.targetId !== undefined && !tournamentBetTargets(open).includes(input.targetId))
    return fail('BAD_TARGET', '베팅할 수 없는 대상입니다.');
  const amount = input.amount ?? rules.min;
  if (amount < rules.min) return fail('STAKE_TOO_LOW', `베팅은 ${rules.min}금부터 할 수 있습니다.`);
  if (tournamentStaked(world, actorId) + amount > rules.max)
    return fail('STAKE_LIMIT', `베팅은 ${rules.max}금까지만 할 수 있습니다.`);
  return world.generals[actorId]!.gold - amount < rules.keepGold
    ? fail('NO_RESOURCE', `금이 부족합니다. 건 뒤에도 ${number(rules.keepGold)}을 남겨야 합니다.`)
    : OK;
}

export const nationStaked = (row: DeepReadonly<NationBettingState>, userId: string | null): number =>
  row.bets.reduce((sum, bet) => sum + (bet.userId === userId ? bet.amount : 0), 0);
/** 유산 포인트 잔액은 월드 밖에 있어 points로 받는다. 넘기지 않으면 잔액은 엔진이 따로 본다. */
export function checkNationBet(
  world: WorldView,
  actorId: number,
  tick: number,
  input: { bettingId: number; selection?: readonly number[]; amount?: number },
  points?: number,
): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  const { config, nationBetting } = world.contest!;
  const rules = config.nationBetting;
  const { userId } = world.generals[actorId]!;
  if (userId === null) return fail('NO_GENERAL', '사람 장수만 걸 수 있습니다.');
  const row = nationBetting.open.find((entry) => entry.id === input.bettingId);
  if (!row)
    return input.bettingId < nationBetting.nextId
      ? fail('BETTING_CLOSED', '이미 끝난 베팅입니다')
      : fail('NO_BETTING', '없는 베팅입니다');
  if (tick >= row.closesTick) return fail('BETTING_CLOSED', '이미 마감된 베팅입니다');
  if (input.selection) {
    if (new Set(input.selection).size !== input.selection.length)
      return fail('BAD_SELECTION', '같은 후보를 두 번 골랐습니다.');
    if (input.selection.length !== row.selectCount) return fail('BAD_SELECTION', '고른 후보의 수가 맞지 않습니다.');
    if (input.selection.some((index) => index >= row.candidates.length))
      return fail('BAD_SELECTION', '후보에 없는 선택입니다.');
  }
  const amount = input.amount ?? rules.min;
  if (amount < rules.min || amount % rules.step !== 0)
    return fail('BAD_AMOUNT', `유산 포인트 ${rules.min}부터 ${rules.step}포인트 단위로 걸 수 있습니다.`);
  const staked = nationStaked(row, userId);
  if (staked + amount > rules.max)
    return fail('STAKE_LIMIT', `유산 포인트는 ${rules.max - staked}까지만 걸 수 있습니다.`);
  return points !== undefined && points < amount ? fail('NO_POINTS', '유산 포인트가 충분하지 않습니다.') : OK;
}

/** 내용 없이 부르면 매물을 올릴 수 있는 처지인지 본다. */
export function checkAuctionOpen(
  world: WorldView,
  actorId: number,
  tick: number,
  input?: ContestPayload<'auction.open'>,
): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  const { auction, config } = world.contest!;
  const rules = config.auction;
  if (tick < rules.openAfterTurns * TICKS_PER_MONTH)
    return fail('TOO_EARLY', `시작하고 ${rules.openAfterTurns}개월이 지나야 경매를 열 수 있습니다.`);
  if (input) {
    const denied = resourceTermsDenied(rules, input);
    if (denied) return fail('BAD_INPUT', denied);
    if (tick + input.turns * TICKS_PER_MONTH > CONTEST_MAX - 2 * TICKS_PER_MONTH)
      return fail('LIMIT', '경매 마감을 그렇게 늦게 잡을 수 없습니다.');
  }
  if (auction.open.some((row) => isPayee(world, row.host?.id, actorId)))
    return fail('ALREADY_HOSTING', '먼저 연 경매가 아직 끝나지 않았습니다.');
  if (!input) return OK;
  const lot = auctionLot(input.kind);
  return world.generals[actorId]![lot] < input.amount + rules.keep[lot]
    ? fail('NO_RESOURCE', `${RESOURCE_NAMES[lot]} ${rules.keep[lot]}은 남겨 두어야 합니다.`)
    : OK;
}

/** 유산 포인트 잔액은 월드 밖에 있어 points로 받는다. 물건 없이 부르면 경매를 열 처지인지만 본다. */
export function checkUniqueOpen(
  world: WorldView,
  actorId: number,
  tick: number,
  input?: ContestPayload<'auction.unique'>,
  points?: number,
): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  const { auction, config } = world.contest!;
  if (world.generals[actorId]!.userId === null) return fail('NO_GENERAL', '사람 장수만 유니크 경매를 열 수 있습니다.');
  if (!world.equipment) return fail('FEATURE_DISABLED', '이 월드에는 유니크 장비가 없습니다.');
  if (tick < config.auction.openAfterTurns * TICKS_PER_MONTH)
    return fail('TOO_EARLY', `시작하고 ${config.auction.openAfterTurns}개월이 지나야 경매를 열 수 있습니다.`);
  if (tick > CONTEST_MAX - UNIQUE_CLOSE_ROOM) return fail('LIMIT', '경매 마감을 그렇게 늦게 잡을 수 없습니다.');
  if (input) {
    if (input.amount < UNIQUE_MIN_POINTS)
      return fail('BAD_INPUT', `유니크 경매는 ${UNIQUE_MIN_POINTS} 포인트부터 열 수 있습니다.`);
    const item = uniqueItem(world, input.itemKey);
    const shop = [...world.equipment.config.items, ...availableEquipmentTools(world.equipment.config)];
    if (!item)
      return shop.some(({ key }) => key === input.itemKey)
        ? fail('BAD_TARGET', '상점에서 살 수 있는 아이템은 경매에 올릴 수 없습니다.')
        : fail('BAD_TARGET', '없는 아이템입니다.');
    if (heldUniques(world, actorId)[item.slot] !== undefined)
      return fail('SLOT_HELD', '같은 부위에 이미 가진 유니크가 있습니다.');
    if (leadingSameSlot(world, actorId, item)) return fail('SLOT_HELD', '같은 부위의 다른 경매에서 이미 1순위입니다.');
    if (auction.unique.some((row) => row.itemKey === item.key))
      return fail('ALREADY_OPEN', '그 유니크는 이미 경매 중입니다.');
  }
  if (auction.unique.some((row) => isPayee(world, row.hostId, actorId)))
    return fail('ALREADY_HOSTING', '먼저 연 경매가 아직 끝나지 않았습니다.');
  if (input && uniqueTaken(world, uniqueItem(world, input.itemKey)!))
    return fail('NO_SUPPLY', '그 유니크를 더 얻을 수 없습니다.');
  return points !== undefined && points < (input?.amount ?? UNIQUE_MIN_POINTS)
    ? fail('NO_POINTS', '경매를 시작할 포인트가 부족합니다.')
    : OK;
}

function checkUniqueBid(
  world: WorldView,
  actorId: number,
  input: { auctionId: number; amount?: number },
  tick: number,
  points?: number,
): ContestCheck {
  const row = world.contest!.auction.unique.find((entry) => entry.id === input.auctionId)!;
  if (tick > row.closesTick) return fail('AUCTION_CLOSED', '경매가 끝났습니다.');
  const { userId } = world.generals[actorId]!;
  if (userId === null) return fail('NO_GENERAL', '사람 장수만 입찰할 수 있습니다.');
  const last = leadingBid(row);
  const amount = input.amount ?? uniqueNextBid(last.amount);
  if (amount <= last.amount) return fail('BID_TOO_LOW', '지금 입찰가보다 높게 불러야 합니다.');
  if (amount * 100 < last.amount * 101) return fail('BID_TOO_LOW', '지금 입찰가보다 1% 이상 높게 불러야 합니다.');
  if (amount < last.amount + 10) return fail('BID_TOO_LOW', '지금 입찰가보다 10 포인트 이상 높게 불러야 합니다.');
  const item = uniqueItem(world, row.itemKey)!;
  const denied = uniqueBidDenied({
    itemKey: item.key,
    equipped: heldUniques(world, actorId)[item.slot] ?? null,
    leadingSameSlot: leadingSameSlot(world, actorId, item, row.id),
  });
  if (denied) return fail('SLOT_HELD', denied);
  return points !== undefined && points < amount - (last.userId === userId ? last.amount : 0)
    ? fail('NO_POINTS', '유산 포인트가 부족합니다.')
    : OK;
}

/** 금액 없이 부르면 가장 낮은 값으로 입찰할 수 있는지 본다. points는 유니크 경매에서만 본다. */
export function checkAuctionBid(
  world: WorldView,
  actorId: number,
  input: { auctionId: number; amount?: number },
  tick: number,
  points?: number,
): ContestCheck {
  const actor = checkContestActor(world, actorId, tick);
  if (!actor.ok) return actor;
  if (world.contest!.auction.unique.some((entry) => entry.id === input.auctionId))
    return checkUniqueBid(world, actorId, input, tick, points);
  const { auction, config } = world.contest!;
  const row = auction.open.find((entry) => entry.id === input.auctionId);
  if (!row)
    return input.auctionId < auction.nextId
      ? fail('AUCTION_CLOSED', '경매가 이미 끝났습니다.')
      : fail('NO_AUCTION', '없는 경매입니다.');
  // 마감 tick까지는 받는다.
  if (tick > row.closesTick) return fail('AUCTION_CLOSED', '경매가 이미 끝났습니다.');
  const amount = input.amount ?? nextAuctionBid(row) ?? row.finishBid;
  if (row.highest && amount <= row.highest.amount) return fail('BID_TOO_LOW', '지금 입찰가보다 높게 불러야 합니다.');
  if (amount < row.startBid) return fail('BID_TOO_LOW', '시작가보다 낮습니다.');
  if (amount > row.finishBid) return fail('BID_OVER_FINISH', '즉시 거래가보다 높게 부를 수 없습니다.');
  if (isPayee(world, row.host?.id, actorId)) return fail('OWN_AUCTION', '자신이 연 경매에는 입찰할 수 없습니다.');
  const pay = auctionPay(row.kind);
  const held = row.highest && isPayee(world, row.highest.generalId, actorId) ? row.highest.amount : 0;
  const { bidKeep } = config.auction;
  return world.generals[actorId]![pay] < amount - held + bidKeep
    ? fail('NO_RESOURCE', `${RESOURCE_NAMES[pay]}이 부족합니다. 입찰한 뒤에도 ${number(bidKeep)}을 남겨야 합니다.`)
    : OK;
}

/** seq를 주면 관리자가 화면에서 본 그 대회인지도 본다. */
export function checkTournamentAdmin(
  world: WorldView,
  kind: 'tournament.start' | 'tournament.cancel',
  seq?: number,
): ContestCheck {
  const allowed = openCheck(world);
  if (!allowed.ok) return allowed;
  const { open } = world.contest!.tournament;
  if (kind === 'tournament.start') return open ? fail('TOURNAMENT_RUNNING', '이미 진행 중인 대회가 있습니다.') : OK;
  if (!open) return fail('NO_TOURNAMENT', '진행 중인 대회가 없습니다.');
  return seq === undefined || seq === open.seq
    ? OK
    : fail('TOURNAMENT_CHANGED', '다른 대회로 바뀌었습니다. 다시 확인해 주세요.');
}

export type ContestOutcome =
  { ok: true; state: WorldState; result: ContestResult; effects: ContestEffects } | ContestFailure;

/** 즉시 행동 하나를 판정하고 새 상태를 돌려준다. 받은 상태는 바꾸지 않는다. 관리자 입력은 actorId가 null이다. */
export function decideContestInput(
  world: WorldView,
  actorId: number | null,
  kind: ContestInputKindKey,
  payload: unknown,
  tick: number,
): ContestOutcome {
  const parsed = contestPayloadSchemas[kind].safeParse(payload);
  if (!parsed.success) return fail('BAD_INPUT', '고른 값이 맞지 않습니다.');
  const effects = contestEffects();
  const done = (state: WorldState, targetId: number): ContestOutcome => ({
    ok: true,
    state,
    result: { targetId, tick },
    effects,
  });
  if (kind === 'tournament.start' || kind === 'tournament.cancel') {
    if (actorId !== null) return fail('NO_AUTHORITY', '관리자 입력이 아닙니다.');
    const { seq: expected } = parsed.data as { seq?: number };
    const check = checkTournamentAdmin(world, kind, expected);
    if (!check.ok) return check;
    const state = cloneWorld(world);
    const contest = state.contest!;
    if (kind === 'tournament.start')
      return done(state, openTournament(state, contest, tick, ADMIN_TOURNAMENT_EVENT, effects).seq);
    const { seq } = contest.tournament.open!;
    cancelTournament(state, contest, tick, effects);
    return done(state, seq);
  }
  if (actorId === null) return fail('NO_GENERAL', '장수가 없습니다.');
  if (kind === 'tournament.join') {
    const { seq } = parsed.data as ContestPayload<'tournament.join'>;
    const check = checkTournamentJoin(world, actorId, tick, seq);
    // 이미 참가했으면 원작처럼 그대로 받고 참가비를 다시 걷지 않는다.
    if (!check.ok) return check.code === 'ALREADY_ENTERED' ? done(cloneWorld(world), seq) : check;
    const state = cloneWorld(world);
    joinTournament(state.contest!, state.generals[actorId]!, developmentCost(state, tick));
    return done(state, seq);
  }
  if (kind === 'tournament.auto') {
    const check = checkContestActor(world, actorId, tick);
    if (!check.ok) return check;
    const { enabled } = parsed.data as ContestPayload<'tournament.auto'>;
    const state = cloneWorld(world);
    const { tournament } = state.contest!;
    const rest = tournament.autoOff.filter((id) => id !== actorId);
    tournament.autoOff = enabled ? rest : [...rest, actorId].sort((a, b) => a - b);
    return done(state, actorId);
  }
  if (kind === 'tournament.bet') {
    const bet = parsed.data as ContestPayload<'tournament.bet'>;
    const check = checkTournamentBet(world, actorId, tick, bet);
    if (!check.ok) return check;
    const state = cloneWorld(world);
    const general = state.generals[actorId]!;
    general.gold -= bet.amount;
    addTournamentBet(state.contest!.tournament.open!.bets, {
      generalId: actorId,
      userId: general.userId,
      targetId: bet.targetId,
      amount: bet.amount,
    });
    return done(state, bet.seq);
  }
  if (kind === 'betting.place') {
    const input = parsed.data as ContestPayload<'betting.place'>;
    const check = checkNationBet(world, actorId, tick, input);
    if (!check.ok) return check;
    const state = cloneWorld(world);
    const row = state.contest!.nationBetting.open.find((entry) => entry.id === input.bettingId)!;
    const userId = state.generals[actorId]!.userId!;
    const selection = [...input.selection].sort((a, b) => a - b);
    const same = row.bets.find((bet) => bet.userId === userId && bet.selection.join() === selection.join());
    if (same) Object.assign(same, { amount: same.amount + input.amount, generalId: actorId });
    else row.bets.push({ generalId: actorId, userId, selection, amount: input.amount });
    effects.heritage.push({
      userId,
      kind: 'BET_STAKE',
      delta: -input.amount,
      key: `nation-bet:${row.id}`,
      text: `${input.amount} 포인트를 베팅에 사용`,
    });
    return done(state, row.id);
  }
  if (kind === 'auction.open') {
    const input = parsed.data as ContestPayload<'auction.open'>;
    const check = checkAuctionOpen(world, actorId, tick, input);
    if (!check.ok) return check;
    const state = cloneWorld(world);
    const { auction } = state.contest!;
    const host = state.generals[actorId]!;
    host[auctionLot(input.kind)] -= input.amount;
    const id = auction.nextId++;
    auction.open.push({
      id,
      kind: input.kind,
      host: { id: actorId, name: host.name },
      amount: input.amount,
      startBid: input.startBid,
      finishBid: input.finishBid,
      openedTick: tick,
      closesTick: tick + input.turns * TICKS_PER_MONTH,
      highest: null,
    });
    return done(state, id);
  }
  if (kind === 'auction.unique') {
    const input = parsed.data as ContestPayload<'auction.unique'>;
    const check = checkUniqueOpen(world, actorId, tick, input);
    if (!check.ok) return check;
    const state = cloneWorld(world);
    const { auction } = state.contest!;
    const id = auction.nextId++;
    // 원작처럼 여는 입찰에는 연장 요청이 없다.
    const first = { generalId: actorId, userId: state.generals[actorId]!.userId!, amount: input.amount, tick };
    auction.unique.push(openUniqueAuction(id, uniqueItem(state, input.itemKey)!, { ...first, extend: false }, effects));
    return done(state, id);
  }
  const bid = parsed.data as ContestPayload<'auction.bid'>;
  const check = checkAuctionBid(world, actorId, bid, tick);
  if (!check.ok) return check;
  const state = cloneWorld(world);
  const unique = state.contest!.auction.unique.find((entry) => entry.id === bid.auctionId);
  if (unique) {
    const { userId } = state.generals[actorId]!;
    const next = { generalId: actorId, userId: userId!, amount: bid.amount, tick, extend: bid.extend ?? false };
    placeUniqueBid(state, unique, uniqueItem(state, unique.itemKey)!, next, effects);
    return done(state, unique.id);
  }
  const row = state.contest!.auction.open.find((entry) => entry.id === bid.auctionId)!;
  placeAuctionBid(state, row, actorId, bid.amount, tick, effects);
  return done(state, row.id);
}
