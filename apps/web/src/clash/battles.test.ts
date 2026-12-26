import { adviseMoves, chooseComputerMove, createClash, legalMoves, resolveRound } from '@opensamguk/rules/clash';
import { describe, expect, test } from 'vitest';
import { assignDuty, BATTLES, dutiesOf, setupOf } from './battles';

describe('연습장의 두 싸움 (AC-INT-31-6)', () => {
  test.each(
    BATTLES.flatMap((battle) => (['attack', 'defend'] as const).map((side) => [battle.title, side, battle] as const)),
  )('%s을 %s로 끝까지 할 수 있다', (_title, mine, battle) => {
    let state = createClash(setupOf(battle, mine, dutiesOf(battle, mine), 'practice'));
    for (let round = 1; round <= 6 && !state.result; round++) {
      expect(adviseMoves(state, mine).every((row) => legalMoves(state, mine).includes(row.choice))).toBe(true);
      state = resolveRound(
        state,
        chooseComputerMove(state, 'attack', 'normal'),
        chooseComputerMove(state, 'defend', 'normal'),
      ).state;
    }
    expect(state.result).not.toBeNull();
  });

  test('다른 부장이 맡은 전법을 고르면 서로 바꾼다', () => {
    expect(assignDuty({ 1: 'charge', 2: 'volley', 3: 'feint' }, 1, 'volley')).toEqual({
      1: 'volley',
      2: 'charge',
      3: 'feint',
    });
    expect(assignDuty({ 1: 'charge', 2: 'volley' }, 1, 'detour')).toEqual({ 1: 'detour', 2: 'volley' });
  });
});
