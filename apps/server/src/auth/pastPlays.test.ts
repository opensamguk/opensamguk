import { expect, it, vi } from 'vitest';
import { listPastPlays } from './pastPlays';

it('AC-INT-32-6 지난 플레이 목록은 월드가 많아도 시나리오 이름을 한 번에 읽고 원본을 내려받지 않는다', async () => {
  const keys = Array.from({ length: 30 }, (_, index) => `s${index}@1`);
  const rows = keys.map((scenarioKey, index) => ({
    worldId: `w${index}`,
    generalId: 1,
    world: {
      name: `월드${index}`,
      scenarioKey,
      startYear: 190,
      result: { endedAt: new Date(0), reason: 'ADMIN_END', winnerName: null, winnerColor: null },
    },
  }));
  // 마지막 시나리오는 자료가 없다.
  const titles = keys
    .slice(0, -1)
    .map((key, index) => ({ name: key.split('@')[0], version: 1, title: `제목${index}` }));
  const $queryRaw = vi.fn(() => Promise.resolve(titles));
  const original = vi.fn(() => Promise.resolve([]));
  const db = {
    seasonGeneral: { findMany: () => Promise.resolve(rows) },
    $queryRaw,
    gameResource: { findMany: original },
  };
  const list = await listPastPlays({ db, user: { id: 'me' } } as unknown as Parameters<typeof listPastPlays>[0]);
  expect(list.map((row) => row.scenarioTitle)).toEqual([...titles.map((row) => row.title), null]);
  expect($queryRaw).toHaveBeenCalledTimes(1);
  expect(original).not.toHaveBeenCalled();
});
