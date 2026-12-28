import { nextActionSequence, type Prisma } from '@opensamguk/db';
import {
  advanceContests,
  CONTEST_STEP_KIND,
  contestDueTick,
  monthlyDate,
  nationBettingDecided,
  TICKS_PER_MONTH,
  type ContestState,
  type WorldState,
} from '@opensamguk/rules';
import type { EngineWorld } from '../features';
import { persistEffects } from '../persist';
import { loadWorld } from '../worldLoader';
import { persistContestEffects } from './state';

/** 다음 장수 턴이나 월 정산 앞까지만 옮긴다. 그 뒤의 경기는 그 사건을 치른 상태로 셈해야 한다. */
async function stepLimit(tx: Prisma.TransactionClient, world: EngineWorld, tick: number) {
  const boundary = world.monthlyTick + TICKS_PER_MONTH;
  // 진행할 장수를 고르는 조건은 TurnLoop와 같다.
  const { year } = monthlyDate(world.startYear, boundary);
  const next = await tx.general.findFirst({
    where: { worldId: world.id, removedAt: null, activeFromYear: { lte: year } },
    orderBy: [{ nextTurnTick: 'asc' }, { id: 'asc' }],
    select: { nextTurnTick: true },
  });
  return Math.min(tick, boundary - 1, next?.nextTurnTick ?? tick);
}
/** 관문과 야지가 아닌 도시를 가진 나라 수다. 규칙의 standingNations와 같다. */
async function countNations(tx: Prisma.TransactionClient, worldId: string) {
  const [row] = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(DISTINCT "nationId")::int AS count FROM "City"
    WHERE "worldId" = ${worldId} AND "nationId" IS NOT NULL AND COALESCE("kind", '') NOT IN ('PASS', 'FIELD')`;
  return row!.count;
}

/**
 * 때가 된 경기, 베팅 마감, 경매 마감, 결과가 나온 국가 베팅을 한 트랜잭션으로 처리한다.
 * 사람의 입력과 같은 번호를 받아 재생에 남는다. 할 일이 없으면 null이다.
 */
export async function processContestStep(
  tx: Prisma.TransactionClient,
  world: EngineWorld,
  tick: number,
): Promise<WorldState | null> {
  // 이 월드의 상태는 저장할 때마다 검증한다. 여기서는 때만 보고 실제 처리 앞에서 다시 읽어 검증한다.
  const contest = world.contestState as unknown as ContestState;
  if (contest.closed) return null;
  const due = contestDueTick(contest);
  const betting = contest.nationBetting.open;
  const decided = betting.length > 0 && nationBettingDecided(betting, await countNations(tx, world.id));
  if (!decided && (due === null || due > tick)) return null;
  const limit = await stepLimit(tx, world, tick);
  if (limit < world.monthlyTick || (!decided && due! > limit)) return null;
  const before = await loadWorld(tx, world.id);
  const { state, effects } = advanceContests(before, limit);
  const sequence = await nextActionSequence(tx, world.id);
  const at = { tick: limit, sequence };
  await tx.inputEvent.create({
    data: {
      worldId: world.id,
      userId: '__engine__',
      generalId: null,
      kind: CONTEST_STEP_KIND,
      idempotencyKey: `${CONTEST_STEP_KIND}:${sequence}`,
      payload: { tick: limit },
      status: 'APPLIED',
      ...at,
      result: { tick: limit },
    },
  });
  await persistEffects(tx, world.id, state, [{ kind: 'world', state }], at, before);
  await persistContestEffects(tx, world.id, effects, at);
  return state;
}
