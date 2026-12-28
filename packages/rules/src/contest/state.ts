import { z } from 'zod';
import { TICKS_PER_MONTH } from '../clock/constants';
import { TOURNAMENT_EVENTS } from '../tournament/match';
import { contestConfigSchema, contestId, contestQuantity, type ContestConfig } from './config';

const boundary = contestQuantity.multipleOf(TICKS_PER_MONTH);
const label = z.string().min(1).max(200);
const integer = z.number().int();
// 자리를 채우는 무명장수는 원작처럼 번호가 음수다.
const participantId = integer.min(-64).refine((id) => id !== 0);
const user = z.string().min(1).nullable();

/** 원작은 한 턴을 60으로 나눈 초마다 한 경기를 치른다. 10,000 tick은 60으로 나누어떨어지지 않아 시작점에서 센다. */
export const TOURNAMENT_STEPS_PER_TURN = 60;
export const TOURNAMENT_SIZE = 64;
export const TOURNAMENT_GROUPS = 8;
/** 예선 뒤 네 번째까지 본선에 가고 본선 두 번째까지 16강에 간다. */
export const TOURNAMENT_PRELIMINARY_PASS = 4;
export const TOURNAMENT_FINAL_PASS = 2;

const groupPlaceSchema = z.strictObject({
  group: integer.min(0).max(TOURNAMENT_GROUPS - 1),
  seat: integer.min(0).max(7),
  win: contestQuantity,
  draw: contestQuantity,
  lose: contestQuantity,
  /** 득실이다. 이긴 쪽이 더하고 진 쪽이 뺀다. */
  score: integer,
  /** 조가 끝나면 순위를 적는다. */
  rank: integer.min(1).max(8).nullable(),
});
export type GroupPlace = z.infer<typeof groupPlaceSchema>;
export const tournamentParticipantSchema = z.strictObject({
  id: participantId,
  name: label,
  kind: z.enum(['human', 'npc', 'nameless']),
  manual: z.boolean(),
  /** 낸 참가비다. 취소하면 돌려준다. */
  fee: contestQuantity,
  leadership: contestQuantity,
  strength: contestQuantity,
  intel: contestQuantity,
  level: contestQuantity,
  preliminary: groupPlaceSchema.nullable(),
  final: groupPlaceSchema.nullable(),
});
export type TournamentParticipant = z.infer<typeof tournamentParticipantSchema>;
export const tournamentFightSchema = z.strictObject({
  attackerId: participantId,
  defenderId: participantId,
  result: z.enum(['attacker', 'defender', 'draw']),
  initialEnergy: z.tuple([integer, integer]),
  // 합마다 [공격 기력, 수비 기력, 공격 피해, 수비 피해, 분노]다. 분노는 1이 공격, 2가 수비, 3이 둘 다다.
  exchanges: z.array(z.tuple([integer, integer, integer, integer, integer])).max(100),
});
export type TournamentFightState = z.infer<typeof tournamentFightSchema>;
export const tournamentMatchSchema = z.strictObject({
  id: contestId,
  stage: integer.min(7).max(10),
  index: contestQuantity,
  attackerId: participantId,
  defenderId: participantId,
  winnerId: participantId.nullable(),
  fight: tournamentFightSchema.nullable(),
});
export type TournamentMatchState = z.infer<typeof tournamentMatchSchema>;
export const tournamentBetSchema = z.strictObject({
  generalId: contestId,
  userId: user,
  targetId: participantId,
  amount: contestId,
});
export type TournamentBet = z.infer<typeof tournamentBetSchema>;
const fights = z.array(tournamentFightSchema.nullable()).length(TOURNAMENT_GROUPS);
export const openTournamentSchema = z.strictObject({
  seq: contestId,
  event: z.enum(TOURNAMENT_EVENTS),
  stage: integer.min(1).max(10),
  phase: contestQuantity,
  openedTick: contestQuantity,
  /** 다음 진행은 baseTick에서 steps번째 경기 간격이다. */
  baseTick: contestQuantity,
  steps: contestQuantity,
  participants: z.array(tournamentParticipantSchema).max(TOURNAMENT_SIZE),
  preliminaryFights: fights,
  finalFights: fights,
  matches: z.array(tournamentMatchSchema).max(15),
  bets: z.array(tournamentBetSchema),
  last: z.strictObject({ stage: integer, index: integer }).nullable(),
});
export type OpenTournament = z.infer<typeof openTournamentSchema>;

export const nationCandidateSchema = z.strictObject({
  id: contestId,
  name: label,
  color: z.string().max(32),
  power: contestQuantity,
  generals: contestQuantity,
  cities: contestQuantity,
});
export type NationCandidate = z.infer<typeof nationCandidateSchema>;
export const nationBetSchema = z.strictObject({
  generalId: contestId,
  userId: z.string().min(1),
  selection: z.array(contestQuantity).min(1),
  amount: contestId,
});
export type NationBet = z.infer<typeof nationBetSchema>;
export const nationBettingSchema = z.strictObject({
  id: contestId,
  name: label,
  selectCount: contestId,
  bonus: contestQuantity,
  openedTick: contestQuantity,
  closesTick: contestQuantity,
  candidates: z.array(nationCandidateSchema).min(1),
  bets: z.array(nationBetSchema),
});
export type NationBettingState = z.infer<typeof nationBettingSchema>;

/** buyRice는 쌀이 매물이라 금으로, sellRice는 금이 매물이라 쌀로 입찰한다. 유니크 경매는 유산 포인트로 입찰해 따로 둔다. */
export const AUCTION_KINDS = ['buyRice', 'sellRice'] as const;
export type AuctionKindKey = (typeof AUCTION_KINDS)[number];
export const openAuctionSchema = z.strictObject({
  id: contestId,
  kind: z.enum(AUCTION_KINDS),
  // null이면 상인이다.
  host: z.strictObject({ id: contestId, name: label }).nullable(),
  amount: contestId,
  startBid: contestId,
  finishBid: contestId,
  openedTick: contestQuantity,
  closesTick: contestQuantity,
  highest: z.strictObject({ generalId: contestId, name: label, amount: contestId, tick: contestQuantity }).nullable(),
});
export type OpenAuction = z.infer<typeof openAuctionSchema>;

/** 부른 포인트는 바로 빠지고 1순위에서 밀리면 userId의 계정으로 돌아간다. */
export const uniqueBidSchema = z.strictObject({
  generalId: contestId,
  userId: z.string().min(1),
  amount: contestId,
  tick: contestQuantity,
  /** 낙찰을 한 번 미뤄 달라는 요청이다. */
  extend: z.boolean(),
});
export type UniqueBid = z.infer<typeof uniqueBidSchema>;
export const uniqueAuctionSchema = z.strictObject({
  id: contestId,
  itemKey: z.string().min(1).max(100),
  // 보유 제한으로 미뤄 상인에게 넘어간 경매는 null이다.
  hostId: contestId.nullable(),
  startBid: contestId,
  openedTick: contestQuantity,
  closesTick: contestQuantity,
  /** 입찰로 밀려도 이때를 넘지 않는다. */
  latestClosesTick: contestQuantity,
  /** 1순위가 바라면 마감을 미룰 수 있는 남은 수다. */
  extensions: contestQuantity,
  /** 부른 차례다. 연 사람이 첫 입찰자라 비지 않고 마지막이 1순위다. */
  bids: z.array(uniqueBidSchema).min(1),
});
export type UniqueAuction = z.infer<typeof uniqueAuctionSchema>;

export const contestStateSchema = z.strictObject({
  version: z.literal(1),
  seed: z.string().min(1).max(1024),
  config: contestConfigSchema,
  monthlyTick: boundary,
  // 월드가 끝나 남은 돈을 모두 돌려준 뒤에는 true다. 그 뒤에는 아무것도 열리지 않는다.
  closed: z.boolean(),
  tournament: z.strictObject({
    nextSeq: contestId,
    /** 앞으로 열릴 종목이다. 뒤에서부터 꺼내고 비면 다시 섞는다. */
    pattern: z.array(z.enum(TOURNAMENT_EVENTS)).max(16),
    lastChampion: label.nullable(),
    /** 자동 신청을 끈 장수다. */
    autoOff: z.array(contestId),
    open: openTournamentSchema.nullable(),
  }),
  nationBetting: z.strictObject({
    nextId: contestId,
    /** 이미 연 일정의 순번이다. */
    done: z.array(contestQuantity),
    open: z.array(nationBettingSchema).max(20),
  }),
  auction: z.strictObject({
    nextId: contestId,
    /** 지금까지 상인이 연 수다. 많을수록 덜 열린다. */
    neutral: z.strictObject({ buyRice: contestQuantity, sellRice: contestQuantity }),
    open: z.array(openAuctionSchema),
    unique: z.array(uniqueAuctionSchema),
  }),
});
export type ContestState = z.infer<typeof contestStateSchema>;

const ordered = (ids: readonly number[], next: number) =>
  ids.every((id, index) => id < next && (index === 0 || ids[index - 1]! < id));

export function readContestState(value: unknown): ContestState {
  const state = contestStateSchema.parse(value);
  const { open } = state.tournament;
  if (open) {
    const ids = new Set(open.participants.map((row) => row.id));
    if (open.seq !== state.tournament.nextSeq - 1 || ids.size !== open.participants.length)
      throw new Error('토너먼트 번호나 참가자를 확인하세요.');
    if (open.stage > 1 && ids.size !== TOURNAMENT_SIZE) throw new Error('토너먼트의 자리가 모두 차지 않았습니다.');
    if (
      open.matches.some((row) => !ids.has(row.attackerId) || !ids.has(row.defenderId)) ||
      open.bets.some((row) => !ids.has(row.targetId))
    )
      throw new Error('토너먼트의 대진이나 베팅에 참가하지 않은 장수가 있습니다.');
  }
  if (
    !ordered(
      state.nationBetting.open.map((row) => row.id),
      state.nationBetting.nextId,
    ) ||
    !ordered(
      state.auction.open.map((row) => row.id),
      state.auction.nextId,
    ) ||
    !ordered(
      state.auction.unique.map((row) => row.id),
      state.auction.nextId,
    )
  )
    throw new Error('국가 베팅이나 경매의 번호를 확인하세요.');
  for (const row of state.nationBetting.open)
    if (
      row.openedTick >= row.closesTick ||
      row.bets.some(
        (bet) =>
          bet.selection.length !== row.selectCount ||
          bet.selection.some(
            (index, at) => index >= row.candidates.length || (at > 0 && bet.selection[at - 1]! >= index),
          ),
      )
    )
      throw new Error('국가 베팅의 후보나 선택을 확인하세요.');
  for (const row of state.auction.open)
    if (
      row.openedTick >= row.closesTick ||
      (row.highest && (row.highest.amount < row.startBid || row.highest.amount > row.finishBid))
    )
      throw new Error('경매 마감이나 최고가를 확인하세요.');
  const { unique } = state.auction;
  if (
    new Set(unique.map((row) => row.itemKey)).size !== unique.length ||
    unique.some(
      (row) =>
        row.openedTick >= row.closesTick ||
        row.closesTick > row.latestClosesTick ||
        row.bids.some((bid, at) => bid.amount < row.startBid || (at > 0 && row.bids[at - 1]!.amount >= bid.amount)),
    )
  )
    throw new Error('유니크 경매의 물건, 마감, 입찰 차례를 확인하세요.');
  if (
    state.closed &&
    (open || state.nationBetting.open.length || state.auction.open.length || state.auction.unique.length)
  )
    throw new Error('끝난 월드에 남은 대회가 있습니다.');
  return state;
}

/** 첫 대회는 첫 월 정산부터 열릴 수 있다. */
export function initialContestState(config: ContestConfig, seed: string): ContestState {
  return readContestState({
    version: 1,
    seed,
    config,
    monthlyTick: 0,
    closed: false,
    tournament: { nextSeq: 1, pattern: [], lastChampion: null, autoOff: [], open: null },
    nationBetting: { nextId: 1, done: [], open: [] },
    auction: { nextId: 1, neutral: { buyRice: 0, sellRice: 0 }, open: [], unique: [] },
  });
}

export const tournamentNextTick = (open: Pick<OpenTournament, 'baseTick' | 'steps'>): number =>
  open.baseTick + Math.round((open.steps * TICKS_PER_MONTH) / TOURNAMENT_STEPS_PER_TURN);

/** 시각이 되어 진행할 것 가운데 가장 이른 때다. 경매는 마감 tick까지 입찰을 받으므로 그다음 tick에 닫는다. */
export function contestDueTick(contest: {
  closed: boolean;
  tournament: { open: Pick<OpenTournament, 'baseTick' | 'steps'> | null };
  auction: {
    open: readonly Pick<OpenAuction, 'closesTick'>[];
    unique: readonly Pick<UniqueAuction, 'closesTick'>[];
  };
}): number | null {
  if (contest.closed) return null;
  const ticks = [...contest.auction.open, ...contest.auction.unique].map((row) => row.closesTick + 1);
  if (contest.tournament.open) ticks.push(tournamentNextTick(contest.tournament.open));
  return ticks.length ? ticks.reduce((least, tick) => Math.min(least, tick)) : null;
}
