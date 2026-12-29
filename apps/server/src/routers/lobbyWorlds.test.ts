import { hashState } from '@opensamguk/shared/node';
import { expect, it, vi } from 'vitest';
import type { Context } from '../context';
import { lobbyRouter } from './lobby';

const statRules = { total: 300, min: 10, max: 95, npcTotal: 150, npcMax: 75, npcMin: 10, count: 5 };
function world(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name: `월드 ${id}`,
    status: 'RUNNING',
    preset: null,
    runtimeOptions: null,
    replayFormat: 3,
    statRules,
    scenarioKey: '1030',
    startYear: 190,
    clockMode: 'REALTIME',
    clockTick: 0,
    clockAnchorAt: new Date(0),
    turnTermMinutes: 60,
    startedAt: new Date(0),
    createdAt: new Date(0),
    result: null,
    _count: { generals: 0 },
    ...over,
  };
}
const scenario = { id: '1030', title: '군웅할거' };
const resource = {
  kind: 'SCENARIO',
  name: '1030',
  version: 1,
  content: scenario,
  contentHash: hashState(scenario),
  source: 'unit fixture',
};
function call(worlds: unknown[], findMany: () => Promise<unknown[]> = async () => [resource]) {
  const warn = vi.fn();
  const tx = {
    world: { findMany: async () => worlds },
    general: { groupBy: async () => [], findMany: async () => [] },
    nation: { groupBy: async () => [] },
    inputEvent: { findMany: async () => [] },
    gameResource: {
      findMany: async ({ where }: { where: { OR: { name: string }[] } }) =>
        ((await findMany()) as (typeof resource)[]).filter((row) => row.name === where.OR[0]!.name),
    },
  };
  const ctx = {
    user: null,
    now: 1000,
    db: { $transaction: async (work: (client: typeof tx) => unknown) => work(tx) },
    reply: { header: vi.fn(), log: { warn } },
  } as unknown as Context;
  return { result: lobbyRouter.createCaller(ctx).worlds(), warn };
}

it.each([
  ['프리셋', { preset: { name: 'private-marker' } }],
  ['능력치 규칙', { statRules: { total: 'private-marker' } }],
  ['시계', { clockAnchorAt: null }],
  ['시나리오', { scenarioKey: 'private_marker' }],
])('AC-INT-31-2 %s 자료가 깨진 월드만 알 수 없음이고 나머지 목록은 나온다', async (_name, broken) => {
  const { result, warn } = call([world('good'), world('bad', broken)]);
  const rows = await result;
  expect(rows).toHaveLength(2);
  expect(rows.find((row) => row.id === 'good')).toMatchObject({ status: 'RUNNING', scenarioTitle: '군웅할거' });
  expect(rows.find((row) => row.id === 'bad')).toEqual({
    id: 'bad',
    name: '월드 bad',
    status: 'UNKNOWN',
    hasGeneral: false,
    createBlockedReason: '월드 상태를 불러오지 못했습니다. 잠시 뒤 다시 봐 주세요.',
  });
  expect(warn).toHaveBeenCalledOnce();
  expect(warn.mock.calls[0]![0]).toMatchObject({ worldId: 'bad', diagnostic: { name: expect.any(String) } });
  expect(JSON.stringify([rows, warn.mock.calls])).not.toMatch(/private.marker/);
});

it('DB에 닿지 못한 실패는 월드 하나의 문제로 바꾸지 않고 목록 전체의 오류로 둔다', async () => {
  const { result } = call([world('good')], () =>
    Promise.reject(Object.assign(new Error('private-marker'), { code: 'P1001' })),
  );
  await expect(result).rejects.toMatchObject({ code: 'INTERNAL_SERVER_ERROR' });
});
