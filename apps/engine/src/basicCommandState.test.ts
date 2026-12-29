import { expect, it, vi } from 'vitest';
import type { Prisma } from '@opensamguk/db';
import { initialReplayState } from '@opensamguk/rules';
import { monthlyFixture } from '../test/monthlyFixture';
import { persistRecruitedGenerals } from './basicCommandState';

async function fixture() {
  const before = initialReplayState(await monthlyFixture()).state,
    state = structuredClone(before),
    id = Math.max(...Object.keys(before.generals).map(Number)) + 1;
  state.generals[id] = { ...structuredClone(before.generals[1]!), id, name: '새사람', userId: null };
  const tx = {
    general: { create: vi.fn() },
    generalTurn: { createMany: vi.fn() },
  };
  return { before, state, id, tx, client: tx as unknown as Prisma.TransactionClient };
}

it('AC-INT-31-4 턴 명령이 만든 장수만 기본 방침과 빈 예턴 30칸으로 저장한다', async () => {
  const { before, state, id, tx, client } = await fixture();
  await persistRecruitedGenerals(client, 'world', before, before, 70);
  expect(tx.general.create).not.toHaveBeenCalled();
  await persistRecruitedGenerals(client, 'world', before, state, 70);
  expect(tx.general.create).toHaveBeenCalledTimes(1);
  expect(tx.general.create.mock.calls[0]![0].data).toMatchObject({
    worldId: 'world',
    id,
    name: '새사람',
    turnRevision: 0,
    defaultPolicy: 'none',
    residenceTick: null,
    // 온 때부터 임기를 세므로 회의실의 기간 제한과 봉급에 쓰인다.
    nationJoinedTick: 70,
  });
  const turns = tx.generalTurn.createMany.mock.calls[0]![0].data;
  expect(turns).toHaveLength(30);
  expect(turns[29]).toEqual({
    worldId: 'world',
    generalId: id,
    slot: 29,
    commandKey: 'rest',
    args: {},
    explicit: false,
  });
});

it('AC-INT-31-4 사람이 만든 장수는 생성 입력이 이미 저장했으므로 다시 만들지 않는다', async () => {
  const human = await fixture();
  human.state.generals[human.id]!.userId = 'user';
  const recruited = await persistRecruitedGenerals(human.client, 'world', human.before, human.state, 70);
  expect(recruited.has(human.id)).toBe(false);
  expect(human.tx.general.create).not.toHaveBeenCalled();
});

it('AC-INT-31-4 원장이 없는 월드의 장수 추가는 저장하지 않고 멈춘다', async () => {
  const old = await fixture();
  delete old.before.nationStrategy!.basic;
  await expect(persistRecruitedGenerals(old.client, 'world', old.before, old.state, 70)).rejects.toThrow();
  expect(old.tx.general.create).not.toHaveBeenCalled();
});
