import { notifyActivityOnCommit, type Prisma } from '@opensamguk/db';
import {
  applyMatchStanding,
  closeContests,
  contestEffectsSchema,
  emptyStanding,
  readContestState,
  type ContestEffects,
  type StandingEvent,
  type StandingRow,
  type WorldState,
  type WorldView,
} from '@opensamguk/rules';
import { PgHeritageRepository } from '../heritage/repository';
import { persistAffairClose } from '../affairs/effects';
import { persistEffects } from '../persist';
import { loadWorld } from '../worldLoader';

type At = { tick: number; sequence: number };

/** 상태 칸을 읽은 값과 견주어 바꾼다. 장수의 금과 쌀은 같은 트랜잭션에서 함께 저장된다. */
export async function persistContestState(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldView,
  next: WorldView,
) {
  if (!before.contest && !next.contest) return;
  if (!before.contest || !next.contest) throw new Error('진행 중 토너먼트와 경매 기능을 바꿀 수 없습니다.');
  const original = readContestState(before.contest);
  const final = readContestState(next.contest);
  if (JSON.stringify(original.config) !== JSON.stringify(final.config) || original.seed !== final.seed)
    throw new Error('진행 중 토너먼트와 경매의 설정이나 시드를 바꿀 수 없습니다.');
  if (JSON.stringify(original) === JSON.stringify(final)) return;
  const changed = await tx.world.updateMany({
    where: { id: worldId, contestState: { equals: original as Prisma.InputJsonValue } },
    data: { contestState: final as Prisma.InputJsonValue },
  });
  if (changed.count !== 1) throw new Error('토너먼트와 경매 상태가 바뀌어 저장을 취소했습니다.');
}

async function applyStandings(tx: Prisma.TransactionClient, worldId: string, events: ContestEffects['standings']) {
  if (!events.length) return;
  const idsOf = (row: StandingEvent) => (row.type === 'match' ? [row.attackerId, row.defenderId] : [row.generalId]);
  const stored = await tx.tournamentStanding.findMany({
    where: {
      worldId,
      event: { in: [...new Set(events.map((row) => row.event))] },
      generalId: { in: [...new Set(events.flatMap(idsOf))] },
    },
  });
  const rows = new Map<string, { event: string; generalId: number; row: StandingRow }>();
  for (const { event, generalId, games, win, draw, lose, score, prizes } of stored)
    rows.set(`${event}:${generalId}`, { event, generalId, row: { games, win, draw, lose, score, prizes } });
  const of = (event: string, generalId: number) => {
    const key = `${event}:${generalId}`;
    const found = rows.get(key) ?? { event, generalId, row: emptyStanding() };
    rows.set(key, found);
    return found.row;
  };
  // 점수는 두 장수의 그때 점수에 달려 있어 경기를 치른 순서대로 더한다.
  for (const event of events) {
    if (event.type === 'match')
      applyMatchStanding(of(event.event, event.attackerId), of(event.event, event.defenderId), event.result);
    else {
      const row = of(event.event, event.generalId);
      row.score += event.score;
      if (event.champion) row.prizes++;
    }
  }
  for (const { event, generalId, row } of rows.values()) {
    const key = { worldId, event, generalId };
    await tx.tournamentStanding.upsert({
      where: { worldId_event_generalId: key },
      create: { ...key, ...row },
      update: row,
    });
  }
}

/** 유산 원장에 적고 잔액을 옮긴다. 탈퇴한 계정이 받을 몫은 사라진다. */
async function moveHeritage(tx: Prisma.TransactionClient, worldId: string, moves: ContestEffects['heritage'], at: At) {
  const repository = new PgHeritageRepository(tx);
  // 여러 월드가 같은 계정들을 만져도 서로 기다리다 멈추지 않도록 계정 순서로 처리한다.
  const users = [...new Set(moves.map((row) => row.userId))].sort();
  await repository.lockAccounts(users);
  for (const userId of users) {
    if ((await repository.lockUser(userId)) !== 'OPEN') continue;
    for (const move of moves)
      if (move.userId === userId)
        await repository.append({
          userId,
          worldId,
          key: `contest:${worldId}:${at.sequence}:${move.key}`,
          kind: move.kind,
          delta: move.delta,
          detail: { version: 1, tick: at.tick, text: move.text },
        });
  }
}

/** 규칙이 돌려준 기록, 전적, 글, 유산 이동을 상태와 같은 트랜잭션에 쓴다. */
export async function persistContestEffects(
  tx: Prisma.TransactionClient,
  worldId: string,
  value: unknown,
  at: At,
): Promise<void> {
  const effects = contestEffectsSchema.parse(value);
  // 종류와 번호가 유일해서 같은 대회나 내기를 두 번 정산하면 트랜잭션 전체가 실패한다.
  if (effects.records.length)
    await tx.contestRecord.createMany({
      data: effects.records.map((record) => ({
        worldId,
        kind: record.kind,
        number: record.number,
        ...at,
        data: record as Prisma.InputJsonValue,
      })),
    });
  await applyStandings(tx, worldId, effects.standings);
  await moveHeritage(tx, worldId, effects.heritage, at);
  if (effects.news.length) {
    await tx.publicNationEvent.createMany({
      data: effects.news.map((row) => ({ ...row, ...at, worldId, nations: [] })),
    });
    await notifyActivityOnCommit(tx, worldId);
  }
  if (!effects.logs.length) return;
  const last = await tx.generalLog.findFirst({
    where: { worldId, sequence: at.sequence },
    orderBy: { ordinal: 'desc' },
    select: { ordinal: true },
  });
  const first = (last?.ordinal ?? -1) + 1;
  await tx.generalLog.createMany({
    data: effects.logs.map((row, index) => ({
      ...row,
      ...at,
      worldId,
      ordinal: first + index,
      commandKey: 'contest',
      kind: 'success',
    })),
  });
}

/**
 * 월드를 끝내는 트랜잭션에서 맡아 둔 금, 쌀, 포인트를 모두 돌려준다. 종료 해시를 만들기 전에 부른다.
 * 순수 재생은 closeReplayContests로 같은 상태를 만든다. 할 일이 없으면 null이다.
 */
export async function persistContestClose(
  tx: Prisma.TransactionClient,
  worldId: string,
  at: At,
): Promise<WorldState | null> {
  const refunded = await persistAffairClose(tx, worldId, at);
  const before = refunded ?? (await loadWorld(tx, worldId));
  const closed = closeContests(before, at.tick);
  if (!closed) return refunded;
  await persistEffects(tx, worldId, closed.state, [{ kind: 'world', state: closed.state }], at, before);
  await persistContestEffects(tx, worldId, closed.effects, at);
  return closed.state;
}
