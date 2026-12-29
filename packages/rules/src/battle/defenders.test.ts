import { expect, it } from 'vitest';
import { canDefend, DEFENSE_STANCE_KIND, storedDefenseStance } from './defenders';
import { commandInitial } from '../../test/commandFixture';
import { applyRecordedInput, initialReplayState } from '../replay';

it('기본 기준 80과 장수가 고른 기준을 훈련과 사기 모두에 적용한다', () => {
  expect(canDefend(1, 79, 80)).toBe(false);
  expect(canDefend(1, 80, 79)).toBe(false);
  expect(canDefend(1, 80, 80)).toBe(true);
  expect(canDefend(1, 60, 59, 60)).toBe(false);
  expect(canDefend(1, 60, 60, 60)).toBe(true);
  expect(canDefend(1, 100, 100, 999)).toBe(false);
  expect(canDefend(0, 100, 100)).toBe(false);
  expect(storedDefenseStance(null)).toEqual({});
  expect(storedDefenseStance(90)).toEqual({ defenseThreshold: 90 });
  expect(() => storedDefenseStance(50)).toThrow();
});

it('replays a validated stance change only for a human general', () => {
  const initial = commandInitial();
  initial.generals[0]!.userId = 'player';
  const row = {
    sequence: 1,
    tick: 0,
    generalId: initial.generals[0]!.id,
    kind: DEFENSE_STANCE_KIND,
    status: 'APPLIED' as const,
    payload: { threshold: 60 },
    result: { threshold: 60 },
  };
  const npc = structuredClone(initial);
  npc.generals[0]!.userId = null;
  expect(() => applyRecordedInput(initialReplayState(npc), row)).toThrow();
  const replay = initialReplayState(initial);
  replay.residenceAnchors = { [row.generalId]: 0 };
  expect(() => applyRecordedInput(replay, { ...row, result: { threshold: 80 } })).toThrow();
  expect(applyRecordedInput(replay, row).state.generals[row.generalId]?.defenseThreshold).toBe(60);
  expect(replay.state.generals[row.generalId]?.defenseThreshold).toBeUndefined();
});
