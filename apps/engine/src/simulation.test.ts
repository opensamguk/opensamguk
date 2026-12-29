import { runSimulationAction } from '@opensamguk/rules';
import { expect, it, vi } from 'vitest';
import { monthlyFixture } from '../test/monthlyFixture';
import { simulateGame } from './simulation';

vi.mock('@opensamguk/rules', async (original) => {
  const real = await original<typeof import('@opensamguk/rules')>();
  return { ...real, runSimulationAction: vi.fn(real.runSimulationAction) };
});

it('AC-M1-17 모의실행은 받은 수렴 보조 옵션으로 규칙을 부른다', async () => {
  const initial = await monthlyFixture();
  for (const general of initial.generals) general.userId = null;
  const run = vi.mocked(runSimulationAction);
  for (const [options, expected] of [
    [{}, true],
    [{ convergence: true }, true],
    [{ convergence: false }, false],
  ] as const) {
    // 첫 차례에 넘긴 값만 보면 되므로 거기서 멈춘다.
    run.mockImplementationOnce((...args) => {
      expect(args[3]).toBe(expected);
      throw new Error('여기까지');
    });
    expect(() => simulateGame(initial, options)).toThrow('여기까지');
  }
});
