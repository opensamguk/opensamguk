import type { createDb, Prisma } from '@opensamguk/db';
import { applyRecordedInput, EVENTS_STEP_KIND, type RecordedInput, type ReplayState } from '@opensamguk/rules';

/** 월 정산 바로 뒤에 엔진이 남긴 사건 기록(부대장 등)을 재생 상태에 이어 붙인다. 기록이 없는 달은 그대로 준다. */
export async function withEventsStep(
  db: ReturnType<typeof createDb>,
  worldId: string,
  tick: number,
  state: ReplayState,
): Promise<ReplayState> {
  const rows = await db.inputEvent.findMany({
    where: { worldId, tick, kind: EVENTS_STEP_KIND, status: 'APPLIED' },
    orderBy: { sequence: 'asc' },
    select: { kind: true, generalId: true, payload: true, result: true, status: true, sequence: true, tick: true },
  });
  return rows.reduce((current, row) => applyRecordedInput(current, row as RecordedInput), state);
}

/** 그 달의 정산 뒤에 사건 기록이 이어졌는가. 이어졌으면 저장한 월 해시는 지금 상태보다 앞의 것이다. */
export async function hasEventsStep(db: Prisma.TransactionClient, worldId: string, tick: number): Promise<boolean> {
  return (await db.inputEvent.count({ where: { worldId, tick, kind: EVENTS_STEP_KIND, status: 'APPLIED' } })) > 0;
}
