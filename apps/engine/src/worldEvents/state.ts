import { notifyActivityOnCommit, type Prisma } from '@opensamguk/db';
import { readWorldEvents, type WorldView } from '@opensamguk/rules';

/** 상태 칸을 읽은 값과 견주어 바꾼다. 새 국가와 장수는 같은 트랜잭션에서 함께 저장된다. */
export async function persistWorldEvents(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldView,
  next: WorldView,
): Promise<void> {
  if (!before.events && !next.events) return;
  if (!before.events || !next.events) throw new Error('진행 중 월드 사건 기능을 바꿀 수 없습니다.');
  const original = readWorldEvents(before.events);
  const final = readWorldEvents(next.events);
  if (JSON.stringify(original.config) !== JSON.stringify(final.config) || original.seed !== final.seed)
    throw new Error('진행 중 월드 사건의 설정이나 시드를 바꿀 수 없습니다.');
  if (JSON.stringify(original) === JSON.stringify(final)) return;
  const changed = await tx.world.updateMany({
    where: { id: worldId, eventState: { equals: original as Prisma.InputJsonValue } },
    data: { eventState: final as Prisma.InputJsonValue },
  });
  if (changed.count !== 1) throw new Error('월드 사건 상태가 바뀌어 저장을 취소했습니다.');
}

export async function persistEventNews(
  tx: Prisma.TransactionClient,
  worldId: string,
  news: readonly string[],
  at: { tick: number; sequence: number },
): Promise<void> {
  if (!news.length) return;
  await tx.publicNationEvent.createMany({
    data: news.map((text) => ({ worldId, kind: 'event', text, nations: [], ...at })),
  });
  await notifyActivityOnCommit(tx, worldId);
}
