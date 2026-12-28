import { nextActionSequence, type Prisma } from '@opensamguk/db';
import {
  advanceWorldEvents,
  EVENTS_STEP_KIND,
  reputationInputEvents,
  worldEventsDue,
  type WorldState,
} from '@opensamguk/rules';
import { persistExt } from '../extState';
import { loadReplayState } from '../monthly';
import { appendReputationEvents } from '../reputationState';
import { engineFeatures, type EngineWorld } from '../features';
import { persistQueuedPersonnelStep } from '../ruleFeatures';
import { loadWorld } from '../worldLoader';
import { PgHeritageRepository } from '../heritage/repository';
import { persistAffairEffects } from '../affairs/effects';
import { persistContestClose } from '../contest/state';

/** 월 정산 뒤에 서버가 엔진을 거치지 않고 번호를 받아 적는 예턴 편집이다. 사건의 조건을 바꾸지 않는다. */
const TURN_EDIT_KINDS = ['turns.set', 'nationTurns.set'];

/**
 * 이 달의 사건을 아직 살피지 않았는가. 사건은 월 정산 바로 다음 차례에만 살핀다.
 * 그 뒤에 엔진이 다른 번호를 썼으면 이미 살핀 달이라, 엔진을 다시 켜도 달라진 상태로 다시 치르지 않는다.
 */
async function worldEventsPending(tx: Prisma.TransactionClient, world: EngineWorld): Promise<boolean> {
  const month = await tx.yearbookSnapshot.findUnique({
    where: { worldId_tick: { worldId: world.id, tick: world.monthlyTick } },
    select: { sequence: true },
  });
  if (!month) return false;
  const edits = await tx.inputEvent.count({
    where: { worldId: world.id, sequence: { gt: month.sequence }, kind: { in: TURN_EDIT_KINDS } },
  });
  return world.actionSequence === month.sequence + edits;
}

/**
 * 월 정산 바로 뒤에 일어나는 사건을 한 트랜잭션으로 처리한다. 사람의 입력과 같은 번호를 받아 재생에 남는다.
 * 할 일이 없는 달에는 기록을 만들지 않고 null을 준다.
 */
export async function processWorldEventsStep(
  tx: Prisma.TransactionClient,
  world: EngineWorld,
): Promise<{ state: WorldState; ended: boolean } | null> {
  // 첫 달에는 월 정산이 없다.
  if (world.monthlyTick === 0 || !(await worldEventsPending(tx, world))) return null;
  const before = await loadWorld(tx, world.id);
  if (!worldEventsDue(before, world.monthlyTick)) return null;
  const at = { tick: world.monthlyTick };
  const payload = { tick: at.tick };
  const key = `${EVENTS_STEP_KIND}:${at.tick}`;
  const { state: next, effects } = advanceWorldEvents(before, at.tick);
  const beforeReplay = await loadReplayState(tx, world.id, before);
  const sequence = await nextActionSequence(tx, world.id);
  const input = {
    sequence,
    ...at,
    generalId: null,
    kind: EVENTS_STEP_KIND,
    status: 'APPLIED' as const,
    payload,
    result: payload,
  };
  await tx.inputEvent.create({
    data: { worldId: world.id, userId: '__engine__', idempotencyKey: key, ...input },
  });
  await persistQueuedPersonnelStep(tx, world, beforeReplay, input, next);
  await persistExt(tx, world.id, before.ext, next.ext);
  await appendReputationEvents(tx, world.id, reputationInputEvents({ before, after: next, input }));
  let reconciled: WorldState | undefined;
  for (const feature of engineFeatures)
    if (feature.key !== 'personnel' && feature.afterQueuedInput)
      reconciled = (await feature.afterQueuedInput(tx, world, beforeReplay, input, reconciled)) ?? undefined;
  const ended = next.events!.invasion?.won != null;
  if (ended) await new PgHeritageRepository(tx).lockWorldAccounts(world.id);
  await persistAffairEffects(tx, world.id, effects, { ...at, sequence }, EVENTS_STEP_KIND);
  // 이민족과의 싸움이 끝나면 월드도 끝난다. 보통 종료와 같이 대회와 경매에 맡아 둔 것을 돌려준다.
  const closed = ended ? await persistContestClose(tx, world.id, { ...at, sequence }) : null;
  return { state: closed ?? (await loadWorld(tx, world.id)), ended };
}
