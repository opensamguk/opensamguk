import type { Prisma } from '@opensamguk/db';
import { CONTEST_ADMIN_KINDS, decideContestInput, heritageCost, isContestInputKind } from '@opensamguk/rules';
import type { QueuedInputHandler } from '../features';
import { PgHeritageRepository } from '../heritage/repository';
import { databaseNow } from '../lease';
import { loadWorld } from '../worldLoader';
import { persistEffects } from '../persist';
import { persistContestEffects } from './state';

// 순환 import 중 등록표가 읽을 수 있도록 함수 선언으로 둔다.
export function processContestInput(...args: Parameters<QueuedInputHandler>): ReturnType<QueuedInputHandler> {
  return handleContestInput(...args);
}
const handleContestInput: QueuedInputHandler = async (tx, world, event, context) => {
  if (!isContestInputKind(event.kind)) throw new Error('토너먼트, 베팅, 경매 입력 종류를 확인하세요.');
  const reject = (code: string, message: string) => ({ status: 'REJECTED' as const, result: { code, message } });
  if (world.status !== 'RUNNING') return reject('WORLD_CLOSED', '실행 중인 월드가 아닙니다.');
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${event.userId} FOR SHARE`;
  const user = await tx.user.findUnique({ where: { id: event.userId }, select: { status: true, role: true } });
  if (user?.status !== 'ACTIVE') return reject('ACTOR_INACTIVE', '활성 계정이 아닙니다.');
  const admin = CONTEST_ADMIN_KINDS.includes(event.kind);
  if (admin && (user.role !== 'ADMIN' || event.generalId !== null))
    return reject('NO_AUTHORITY', '관리자만 할 수 있습니다.');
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
  if (!admin) {
    if (event.generalId === null) return reject('NO_GENERAL', '장수가 없습니다.');
    // 차감과 앞선 입찰자의 환불이 여러 장수를 바꾸지만 World 행 잠금이 월드 안의 쓰기를 한 줄로 세운다.
    await tx.$queryRaw`SELECT id FROM "General" WHERE "worldId"=${world.id} AND id=${event.generalId} FOR UPDATE`;
  }
  const before = await loadWorld(tx, world.id);
  if (event.generalId !== null && before.generals[event.generalId]?.userId !== event.userId)
    return reject('NOT_OWNER', '내가 맡은 장수가 아닙니다.');
  const outcome = decideContestInput(before, event.generalId, event.kind, event.payload, context.tick);
  if (!outcome.ok) return reject(outcome.code, outcome.message);
  // 유산 잔액은 월드 밖에 있어 여기서 본다. 돌려받는 앞 입찰자의 행까지 함께 잠가야 다른 월드와 엇갈려 멈추지 않는다.
  const cost = heritageCost(outcome.effects);
  if (cost > 0) {
    const balances = await new PgHeritageRepository(tx).lockAccounts(outcome.effects.heritage.map((row) => row.userId));
    if ((balances.get(event.userId) ?? 0) < cost) return reject('NO_POINTS', '유산 포인트가 충분하지 않습니다.');
  }
  await persistEffects(tx, world.id, outcome.state, [{ kind: 'world', state: outcome.state }], context, before);
  await persistContestEffects(tx, world.id, outcome.effects, { tick: context.tick, sequence: context.sequence });
  return { status: 'APPLIED', result: outcome.result as Prisma.InputJsonValue };
};
