import { expect, it } from 'vitest';
import { tacticalFixture } from '../../test/tacticalFixture';
import { contestReplay } from '../../test/contestFixture';
import {
  applyHeritageSpecialtyPurchase,
  HERITAGE_SPECIALTY_KIND,
  SPECIALTY_RESET_BUSY,
  specialtyResetBusy,
} from './specialty';

it('AC-INT-32-6 전투에 나간 장수는 전투 특기를 초기화하지 못하고 예약은 할 수 있다', () => {
  const { world, battle } = tacticalFixture();
  expect(specialtyResetBusy(world, 1, { action: 'reset' })).toBe(true);
  expect(specialtyResetBusy(world, 2, { action: 'reset' })).toBe(true);
  expect(specialtyResetBusy(world, 3, { action: 'reset' })).toBe(false);
  expect(specialtyResetBusy(world, 1, { action: 'reserve', specialty: '기병' })).toBe(false);
  const { replay } = contestReplay(0);
  const busy = { ...replay, state: { ...world, generals: replay.state.generals } };
  const input = {
    sequence: 1,
    tick: 0,
    generalId: 1,
    kind: HERITAGE_SPECIALTY_KIND,
    status: 'APPLIED' as const,
    payload: { action: 'reset' },
    result: {},
  };
  expect(() => applyHeritageSpecialtyPurchase(busy, input)).toThrow(SPECIALTY_RESET_BUSY);
  battle.settled = true;
  expect(specialtyResetBusy(world, 1, { action: 'reset' })).toBe(false);
});
