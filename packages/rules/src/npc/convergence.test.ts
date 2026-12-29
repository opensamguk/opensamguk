import { expect, it, vi } from 'vitest';
import { allRulesInitial } from '../../test/allRulesFixture';
import { initialReplayState, runSimulationAction } from '../replay';
import { chooseGeneralTurn } from './index';

vi.mock('./index', async (original) => {
  const real = await original<typeof import('./index')>();
  return { ...real, chooseGeneralTurn: vi.fn(real.chooseGeneralTurn) };
});

// 보정이 50년 뒤에 점수를 올리는지는 npc.test.ts가 본다. 짧은 모의실행은 그 전에 끝나므로 옵션이 판단까지 가는지를 여기서 본다.
it('AC-M1-17 모의실행의 수렴 보조 옵션이 NPC 판단까지 전달된다', () => {
  const initial = allRulesInitial();
  for (const general of initial.generals) general.userId = null;
  const chosen = vi.mocked(chooseGeneralTurn);
  for (const convergence of [true, false]) {
    chosen.mockClear();
    runSimulationAction(initialReplayState(initial), initial.seed, initial.unitSet, convergence);
    expect(chosen).toHaveBeenCalledTimes(1);
    expect(chosen.mock.calls[0]![3]).toMatchObject({ convergence });
  }
});
