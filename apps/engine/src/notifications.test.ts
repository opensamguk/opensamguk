import { expect, it } from 'vitest';
// eslint-disable-next-line opensamguk/no-cross-package-relative
import { contestReplay } from '../../../packages/rules/test/contestFixture';
import { troopLossNotifications } from './notifications';

const world = { id: 'world', name: '천하', startYear: 190 } as Parameters<typeof troopLossNotifications>[0];

it('AC-INT-32-6 싸움에서 병력을 모두 잃은 사람 장수에게 한 번만 알린다', () => {
  const { state: before } = contestReplay(2);
  before.generals[1]!.crew = 500;
  before.generals[2]!.crew = 500;
  before.generals[5]!.crew = 500;
  const next = structuredClone(before);
  next.generals[1]!.crew = next.generals[5]!.crew = 0;
  next.generals[2]!.crew = 1;
  // 수비병과 싸워 부대 둘을 잃은 장수도, 병력이 남은 장수도, NPC도 함께 넘어온다.
  const sent = troopLossNotifications(world, before, next, [1, 1, 2, 5], 100);
  expect(sent.map((row) => [row.userId, row.event])).toEqual([['user-1', 'troops.lost']]);
  expect(troopLossNotifications(world, before, next, [], 100)).toEqual([]);
});
