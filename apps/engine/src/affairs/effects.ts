import type { Prisma } from '@opensamguk/db';
import { closeAffairs, type AffairEffects, type WorldState } from '@opensamguk/rules';
import { appendNationHistory } from '../commandPersistence';
import { PgHeritageRepository } from '../heritage/repository';
import { persistEffects } from '../persist';
import { loadWorld } from '../worldLoader';
import { persistEventNews } from '../worldEvents/state';

type At = { tick: number; sequence: number };

/** 규칙이 돌려준 소식, 개인 기록, 유산 이동을 상태와 같은 트랜잭션에 쓴다. */
export async function persistAffairEffects(
  tx: Prisma.TransactionClient,
  worldId: string,
  effects: AffairEffects,
  at: At,
  commandKey: string,
): Promise<void> {
  const repository = new PgHeritageRepository(tx);
  // 여러 월드가 같은 계정들을 만져도 서로 기다리다 멈추지 않도록 계정 순서로 처리한다.
  await repository.lockAccounts(effects.heritage.map((row) => row.userId));
  for (const move of [...effects.heritage].sort((a, b) => a.userId.localeCompare(b.userId))) {
    if ((await repository.lockUser(move.userId)) !== 'OPEN') continue;
    await repository.append({
      userId: move.userId,
      worldId,
      key: `affair:${worldId}:${at.sequence}:${move.key}`,
      kind: move.kind,
      delta: move.delta,
      detail: { version: 1, tick: at.tick, text: move.text },
    });
  }
  await persistEventNews(tx, worldId, effects.news, at);
  for (const row of effects.history ?? []) await appendNationHistory(tx, worldId, at.tick, row.nationId, row.text);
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
      commandKey,
      kind: 'success',
    })),
  });
}

/** 월드를 끝낼 때 아직 못 받은 유니크 값을 돌려준다. 재생은 closeReplayContests가 같은 상태를 만든다. */
export async function persistAffairClose(
  tx: Prisma.TransactionClient,
  worldId: string,
  at: At,
): Promise<WorldState | null> {
  const before = await loadWorld(tx, worldId);
  const closed = closeAffairs(before);
  if (!closed) return null;
  await persistEffects(tx, worldId, closed.state, [{ kind: 'world', state: closed.state }], at, before);
  await persistAffairEffects(tx, worldId, closed.effects, at, 'affair.close');
  return closed.state;
}
