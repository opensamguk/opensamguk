import type { Prisma } from '@opensamguk/db';
import { emptyQueue, type WorldState } from '@opensamguk/rules';

/**
 * 턴 명령이 만든 장수(인재탐색, 의병모집)를 빈 예턴 30칸과 함께 저장하고 그 번호를 돌려준다. 국가 행이 먼저 있어야 한다.
 * 사람이 만든 장수는 장수 생성 입력이 행과 예턴을 이미 썼으므로 여기서 만들지 않는다.
 */
export async function persistRecruitedGenerals(
  tx: Prisma.TransactionClient,
  worldId: string,
  before: WorldState,
  next: WorldState,
  tick: number,
): Promise<ReadonlySet<number>> {
  const recruited = new Set<number>();
  for (const general of Object.values(next.generals)) {
    if (before.generals[general.id] || general.userId !== null) continue;
    if (!before.nationStrategy?.basic) throw new Error('장수를 만들 수 없는 명령이 새 장수를 추가했습니다.');
    await tx.general.create({
      data: {
        ...general,
        movePath: [],
        // 의병과 사건으로 온 장수는 처음부터 나라에 있어 이때가 임관한 때다.
        ...(general.nationId === null ? {} : { nationJoinedTick: tick }),
        worldId,
        turnRevision: 0,
        defaultPolicy: 'none',
        lastActiveTick: null,
        lastActiveAt: null,
        residenceTick: null,
      },
    });
    await tx.generalTurn.createMany({
      data: emptyQueue().map((entry, slot) => ({
        worldId,
        generalId: general.id,
        slot,
        commandKey: entry.commandKey,
        args: entry.args as Prisma.InputJsonValue,
        explicit: false,
      })),
    });
    recruited.add(general.id);
  }
  return recruited;
}
