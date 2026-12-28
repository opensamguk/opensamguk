import { z } from 'zod';
import { HERITAGE_V1 } from '@opensamguk/rules';
import type { HeritageBalanceStore, HeritageIdentity, HeritageReadStore } from './ports';

// 토너먼트 상, 국가 베팅, 유니크 경매, 무작위 유니크, 주인 확인이다(INT-32). 내역 글을 원장의 detail.text에 함께 적는다.
const CONTEST_KINDS = [
  'BET_STAKE',
  'BET_PAYOUT',
  'BET_REFUND',
  'TOURNAMENT',
  'AUCTION_BID',
  'AUCTION_REFUND',
  'UNIQUE_BUY',
  'UNIQUE_REFUND',
  'OWNER_CHECK',
] as const;
const kindSchema = z.enum([
  'SEASON_CREDIT',
  'CREATION_SPEND',
  'CREATION_REFUND',
  'BENEFIT_SPEND',
  'SPECIALTY_REFUND',
  'FORFEIT',
  ...CONTEST_KINDS,
]);
const contestDetail = z.object({ text: z.string().min(1) });
const refundDetail = z.object({ reason: z.enum(['ADMIN_END', 'ADMIN_RESET']) });
const creditDetail = z.object({
  activityMonths: z.number().int().nonnegative(),
  activityPoints: z
    .number()
    .int()
    .min(0)
    .max(HERITAGE_V1.activityPoints * HERITAGE_V1.activityMonths.length),
  winPoints: z.number().int().min(0).max(HERITAGE_V1.winPoints),
});
export class HeritageReadError extends Error {
  readonly code = 'UNAUTHORIZED';
  constructor() {
    super('로그인이 필요합니다.');
  }
}
export async function readCreationHeritage(store: HeritageBalanceStore, userId: string) {
  return {
    version: 1 as const,
    userId,
    balance: await store.balance(userId),
    perStat: HERITAGE_V1.perStat,
    perGeneral: HERITAGE_V1.perGeneral,
    statCost: HERITAGE_V1.statCost,
  };
}
export async function readHeritageMine(store: HeritageReadStore, identity: HeritageIdentity) {
  const snapshot = await store.mine(identity);
  if (!snapshot.authenticated) throw new HeritageReadError();
  return {
    userId: identity.userId,
    balance: snapshot.balance,
    perStat: HERITAGE_V1.perStat,
    perGeneral: HERITAGE_V1.perGeneral,
    statCost: HERITAGE_V1.statCost,
    perSeason: HERITAGE_V1.perSeason,
    activityMonths: [...HERITAGE_V1.activityMonths],
    activeWorlds: snapshot.activeWorlds.map((world) => {
      const next = HERITAGE_V1.activityMonths.find((threshold) => threshold > world.activityMonths);
      return {
        ...world,
        activityPoints:
          HERITAGE_V1.activityPoints *
          HERITAGE_V1.activityMonths.filter((threshold) => threshold <= world.activityMonths).length,
        monthsToNextPoint: next === undefined ? null : next - world.activityMonths,
      };
    }),
    activityPoints: HERITAGE_V1.activityPoints,
    winPoints: HERITAGE_V1.winPoints,
    entries: snapshot.entries.map((entry) => ({
      id: entry.id,
      kind: kindSchema.parse(entry.kind),
      worldId: entry.worldId,
      worldName: entry.worldName,
      delta: entry.delta,
      createdAt: entry.createdAt,
      ...(entry.kind === 'SEASON_CREDIT' ? { credit: creditDetail.parse(entry.detail) } : {}),
      ...(entry.kind === 'CREATION_REFUND' ? { refund: refundDetail.parse(entry.detail) } : {}),
      ...(CONTEST_KINDS.some((kind) => kind === entry.kind) ? { text: contestDetail.parse(entry.detail).text } : {}),
    })),
  };
}
