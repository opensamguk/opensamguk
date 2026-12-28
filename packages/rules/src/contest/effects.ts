import { z } from 'zod';
import { TOURNAMENT_EVENTS } from '../tournament/match';
import { contestId, contestQuantity } from './config';
import { contestRecordSchema } from './records';

const integer = z.number().int();
const text = z.string().min(1).max(1000);
/** 순위표에 차례로 더할 일이다. 점수는 두 장수의 그때 점수에 달려 있어 순서대로 적용한다. */
export const standingEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('match'),
    event: z.enum(TOURNAMENT_EVENTS),
    attackerId: contestId,
    defenderId: contestId,
    result: z.enum(['attacker', 'defender', 'draw']),
  }),
  z.strictObject({
    type: z.literal('prize'),
    event: z.enum(TOURNAMENT_EVENTS),
    generalId: contestId,
    score: contestQuantity,
    champion: z.boolean(),
  }),
]);
export type StandingEvent = z.infer<typeof standingEventSchema>;
/** 계정의 유산 포인트를 옮기는 일이다. key는 월드 안에서 하나뿐이라 두 번 적히지 않는다. */
export const heritageMoveSchema = z.strictObject({
  userId: z.string().min(1),
  kind: z.enum(['BET_STAKE', 'BET_PAYOUT', 'BET_REFUND', 'TOURNAMENT', 'AUCTION_BID', 'AUCTION_REFUND']),
  delta: integer.refine((value) => value !== 0),
  key: z.string().min(1).max(200),
  text,
});
export type HeritageMove = z.infer<typeof heritageMoveSchema>;

/** 규칙 상태에 남지 않는 결과다. 엔진이 같은 트랜잭션에서 표에 쓰고 재생은 버린다. */
export const contestEffectsSchema = z.strictObject({
  records: z.array(contestRecordSchema),
  /** 천하 기록이다. */
  news: z.array(z.strictObject({ kind: z.enum(['tournament', 'betting', 'auction']), text })),
  /** 장수의 개인 기록이다. */
  logs: z.array(z.strictObject({ generalId: contestId, text })),
  standings: z.array(standingEventSchema),
  heritage: z.array(heritageMoveSchema),
});
export type ContestEffects = z.infer<typeof contestEffectsSchema>;
export const contestEffects = (): ContestEffects => ({ records: [], news: [], logs: [], standings: [], heritage: [] });
export const hasContestEffects = (effects: ContestEffects): boolean =>
  Object.values(effects).some((rows: readonly unknown[]) => rows.length > 0);

/** 이 결과로 나가는 유산 포인트다. 잔액은 월드 밖에 있어 부르는 쪽이 견준다. */
export const heritageCost = (effects: ContestEffects): number =>
  effects.heritage.reduce((sum, move) => sum - Math.min(0, move.delta), 0);

export type StandingRow = {
  games: number;
  win: number;
  draw: number;
  lose: number;
  score: number;
  prizes: number;
};
export const emptyStanding = (): StandingRow => ({ games: 0, win: 0, draw: 0, lose: 0, score: 0, prizes: 0 });

// 점수식의 출처: core2026 81e101ff, app/game-engine/src/turn/worldCommandHandler.ts 810줄부터 (MIT, resources/NOTICE.md).
/** 낮은 쪽이 이기면 많이 오르고 높은 쪽이 이기면 조금 오른다. rows의 두 줄을 그 자리에서 고친다. */
export function applyMatchStanding(
  attacker: StandingRow,
  defender: StandingRow,
  result: 'attacker' | 'defender' | 'draw',
): void {
  attacker.games++;
  defender.games++;
  if (result === 'draw') {
    const gap = Math.sign(attacker.score - defender.score);
    attacker.draw++;
    defender.draw++;
    attacker.score += gap;
    defender.score -= gap;
    return;
  }
  const [winner, loser] = result === 'attacker' ? [attacker, defender] : [defender, attacker];
  const [gain, loss] = winner.score > loser.score ? [1, 0] : winner.score === loser.score ? [2, 1] : [3, 2];
  winner.win++;
  loser.lose++;
  winner.score += gain;
  loser.score -= loss;
}
