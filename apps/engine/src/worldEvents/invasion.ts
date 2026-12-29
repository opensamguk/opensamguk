import { decideInvasion } from '@opensamguk/rules';
import type { QueuedInputHandler } from '../features';
import { persistExt } from '../extState';
import { databaseNow } from '../lease';
import { persistEffects } from '../persist';
import { loadWorld } from '../worldLoader';
import { persistEventNews } from './state';

// 순환 import 중 등록표가 읽을 수 있도록 함수 선언으로 둔다.
export function processInvasion(...args: Parameters<QueuedInputHandler>): ReturnType<QueuedInputHandler> {
  return handleInvasion(...args);
}
/** 통일로 끝난 월드를 이민족과의 싸움으로 다시 연다. 통일 결과와 시즌 기록, 유산은 이미 확정돼 그대로 둔다. */
const handleInvasion: QueuedInputHandler = async (tx, world, event, { tick, sequence }) => {
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  const now = await databaseNow(tx);
  if (
    await tx.sanction.findFirst({
      where: {
        userId: event.userId,
        liftedAt: null,
        AND: [
          { OR: [{ worldId: null }, { worldId: world.id }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
      },
      select: { id: true },
    })
  )
    return reject('ACTOR_SANCTIONED', '이 월드의 이용이 제한됐습니다.');
  if (event.generalId === null) return reject('NO_GENERAL', '장수가 없습니다.');
  const result = await tx.worldResult.findUnique({ where: { worldId: world.id }, select: { winnerNationId: true } });
  if (world.status !== 'ENDED' || !result) return reject('BAD_STATE', '천하를 통일한 뒤에 부를 수 있습니다.');
  const before = await loadWorld(tx, world.id);
  if (before.generals[event.generalId]?.userId !== event.userId)
    return reject('NOT_OWNER', '내가 맡은 장수가 아닙니다.');
  const outcome = decideInvasion(before, result.winnerNationId, event.generalId, event.payload, tick);
  if (!outcome.ok) return reject(outcome.code, outcome.message);
  const applied = { tick, winnerNationId: result.winnerNationId! };
  const at = { tick, sequence };
  await persistEffects(tx, world.id, outcome.state, [{ kind: 'world', state: outcome.state }], at, before);
  await persistExt(tx, world.id, before.ext, outcome.state.ext);
  await persistEventNews(tx, world.id, outcome.news, at);
  const opened = await tx.world.updateMany({
    where: { id: world.id, status: 'ENDED', clockRevision: world.clockRevision },
    data: { status: 'RUNNING', endedAt: null, clockAnchorAt: now, clockRevision: { increment: 1 } },
  });
  if (opened.count !== 1) throw new Error('월드 시계가 바뀌어 이민족 소환을 취소했습니다.');
  return { status: 'APPLIED', result: applied };
};
