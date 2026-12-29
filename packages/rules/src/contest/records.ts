import { z } from 'zod';
import { TOURNAMENT_EVENTS } from '../tournament/match';
import { TOURNAMENT_REACHES, contestId, contestQuantity } from './config';
import {
  AUCTION_KINDS,
  nationBetSchema,
  nationCandidateSchema,
  tournamentFightSchema,
  tournamentMatchSchema,
  tournamentParticipantSchema,
  uniqueAuctionSchema,
} from './state';

// 끝난 대회, 국가 베팅, 경매의 기록이다. 규칙 상태에는 남기지 않고 엔진이 덧붙이기만 하는 표에 쓴다.
export const tournamentRecordSchema = z.strictObject({
  kind: z.literal('tournament'),
  number: contestId,
  event: z.enum(TOURNAMENT_EVENTS),
  openedTick: contestQuantity,
  closedTick: contestQuantity,
  outcome: z.enum(['finished', 'cancelled']),
  participants: z.array(tournamentParticipantSchema),
  preliminaryFights: z.array(tournamentFightSchema.nullable()),
  finalFights: z.array(tournamentFightSchema.nullable()),
  matches: z.array(tournamentMatchSchema),
  championId: z.number().int().nullable(),
  runnerUpId: z.number().int().nullable(),
  rewards: z.array(
    z.strictObject({
      generalId: contestId,
      reach: z.enum(TOURNAMENT_REACHES),
      gold: contestQuantity,
      experience: contestQuantity,
      // 받을 사람이 없으면 null이다.
      paidTo: contestId.nullable(),
    }),
  ),
  /** 걸린 금은 나눠 준 금과 잃은 금의 합과 늘 같다. 맞힌 사람이 없으면 모두 잃는다. */
  betting: z.strictObject({
    total: contestQuantity,
    paid: contestQuantity,
    lost: contestQuantity,
    winnerTotal: contestQuantity,
  }),
});
export type TournamentRecord = z.infer<typeof tournamentRecordSchema>;
export const bettingRecordSchema = z.strictObject({
  kind: z.literal('betting'),
  number: contestId,
  name: z.string(),
  selectCount: contestId,
  bonus: contestQuantity,
  openedTick: contestQuantity,
  closesTick: contestQuantity,
  closedTick: contestQuantity,
  outcome: z.enum(['settled', 'refunded']),
  candidates: z.array(nationCandidateSchema.extend({ won: z.boolean() })),
  /** 맞힌 후보의 자리다. 돌려준 내기는 비어 있다. */
  winners: z.array(contestQuantity),
  total: contestQuantity,
  paid: contestQuantity,
  bets: z.array(nationBetSchema.extend({ matched: contestQuantity, payout: contestQuantity })),
});
export type BettingRecord = z.infer<typeof bettingRecordSchema>;
const person = z.strictObject({ id: contestId, name: z.string() }).nullable();
export const auctionRecordSchema = z.strictObject({
  kind: z.literal('auction'),
  number: contestId,
  auction: z.enum(AUCTION_KINDS),
  openedTick: contestQuantity,
  closedTick: contestQuantity,
  host: person,
  amount: contestId,
  outcome: z.enum(['sold', 'unsold', 'cancelled']),
  winner: person,
  price: contestId.nullable(),
  // 매물과 대금(또는 환급)을 실제로 받은 장수다. 상인의 몫과 받을 사람이 없는 몫은 null이다.
  lotTo: contestId.nullable(),
  payTo: contestId.nullable(),
});
export type AuctionRecord = z.infer<typeof auctionRecordSchema>;
/** 유니크 경매는 자원 경매와 내는 것이 달라 종류를 나눈다. 번호는 함께 센다. */
export const uniqueAuctionRecordSchema = z.strictObject({
  kind: z.literal('unique'),
  number: contestId,
  item: z.strictObject({ key: z.string(), name: z.string(), slot: z.string() }),
  closedTick: contestQuantity,
  outcome: z.enum(['sold', 'cancelled']),
  winner: person,
  /** 닫기 바로 앞의 상태다. */
  auction: uniqueAuctionSchema,
});
export type UniqueAuctionRecord = z.infer<typeof uniqueAuctionRecordSchema>;
export const contestRecordSchema = z.discriminatedUnion('kind', [
  tournamentRecordSchema,
  bettingRecordSchema,
  auctionRecordSchema,
  uniqueAuctionRecordSchema,
]);
export type ContestRecord = z.infer<typeof contestRecordSchema>;
