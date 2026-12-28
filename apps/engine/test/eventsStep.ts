import type { createDb, Prisma } from '@opensamguk/db';
import {
  applyRecordedInput,
  EVENTS_STEP_KIND,
  initialReplayStateWithRegistry,
  ruleRegistry,
  runArchiveReplayAction,
  type RecordedInput,
  type ReplayState,
} from '@opensamguk/rules';
import { hashState } from '@opensamguk/shared/node';
import { exportReplay, readArchive } from '../src/replay';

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

/** 생성 원본에서 지금 저장된 마지막 순번까지 다시 돌린 상태의 해시다. 월 해시 뒤에 이어진 사건까지 견줄 때 쓴다. */
export async function replayedHash(db: ReturnType<typeof createDb>, worldId: string): Promise<string> {
  const { origin } = readArchive(await exportReplay(db, worldId));
  if (origin.version !== 3) throw new Error('형식 3 생성 원본이 필요합니다.');
  const { actionSequence } = await db.world.findUniqueOrThrow({ where: { id: worldId } });
  const rows = await db.inputEvent.findMany({
    where: { worldId, sequence: { gt: 0, lte: actionSequence } },
    select: { kind: true, generalId: true, payload: true, result: true, status: true, sequence: true, tick: true },
  });
  const inputs = new Map(rows.map((row) => [row.sequence, row as RecordedInput]));
  const { initial } = origin;
  let state = initialReplayStateWithRegistry(initial, ruleRegistry, origin.featureData ?? {});
  for (let sequence = 1; sequence <= actionSequence; sequence++) {
    const input = inputs.get(sequence);
    state = input
      ? applyRecordedInput(state, input, ruleRegistry, { unitSet: initial.unitSet })
      : runArchiveReplayAction(state, initial.seed, initial.unitSet, ruleRegistry);
  }
  return hashState(state);
}

/** 그 달의 정산 뒤에 사건 기록이 이어졌는가. 이어졌으면 저장한 월 해시는 지금 상태보다 앞의 것이다. */
export async function hasEventsStep(db: Prisma.TransactionClient, worldId: string, tick: number): Promise<boolean> {
  return (await db.inputEvent.count({ where: { worldId, tick, kind: EVENTS_STEP_KIND, status: 'APPLIED' } })) > 0;
}
