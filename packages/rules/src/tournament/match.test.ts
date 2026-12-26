import { createRng, type Rng } from '@opensamguk/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveTournamentMatch,
  tournamentLevel,
  TOURNAMENT_EVENTS,
  TOURNAMENT_MAX_PHASES,
  type TournamentEvent,
  type TournamentFighter,
  type TournamentMatchResult,
} from './match';

type MatchInput = Parameters<typeof resolveTournamentMatch>[0];
const fighter = (leadership: number, strength: number, intel: number, level = 0): TournamentFighter => ({
  leadership,
  strength,
  intel,
  level,
});
const attacker = fighter(70, 80, 60);
const defender = fighter(90, 40, 75);
const inputFor = (
  event: TournamentEvent,
  a = attacker,
  d = defender,
  kind: MatchInput['kind'] = 'knockout',
): MatchInput => ({ event, kind, attacker: a, defender: d });

// Claude 계획 G1~G6의 고정 값이다. 구현으로 다시 생성하지 않는다.
const goldens = [
  {
    id: 'G1',
    event: 'total',
    h: attacker,
    a: defender,
    seed: 'T4-54 golden',
    start: [980, 957],
    end: [-9, -76],
    phases: 11,
    winner: 'attacker',
    calls: 85,
  },
  {
    id: 'G2',
    event: 'strength',
    h: attacker,
    a: defender,
    seed: 'T4-54 golden',
    start: [800, 400],
    end: [619, -26],
    phases: 5,
    winner: 'attacker',
    calls: 38,
  },
  {
    id: 'G3',
    event: 'intel',
    h: attacker,
    a: defender,
    seed: 'T4-54 golden',
    start: [600, 750],
    end: [-13, 210],
    phases: 8,
    winner: 'defender',
    calls: 61,
  },
  {
    id: 'G4',
    event: 'leadership',
    h: fighter(50, 50, 50),
    a: fighter(50, 50, 50),
    seed: 'T4-54 golden',
    start: [500, 500],
    end: [7, -13],
    phases: 11,
    winner: 'attacker',
    calls: 78,
  },
  {
    id: 'G5',
    event: 'strength',
    h: fighter(0, 0, 0),
    a: fighter(0, 0, 0),
    seed: 'T4-54 golden',
    start: [0, 0],
    end: [0, 0],
    phases: 1,
    winner: 'defender',
    calls: 4,
  },
  {
    id: 'G6',
    event: 'total',
    h: attacker,
    a: defender,
    seed: 'T4-54 other',
    start: [980, 957],
    end: [10, -68],
    phases: 10,
    winner: 'attacker',
    calls: 81,
  },
] as const;

function checkInvariants(input: MatchInput, result: TournamentMatchResult): void {
  const check = (condition: boolean, id: string) => {
    if (!condition) throw new Error(`${id}: ${JSON.stringify({ input, result })}`);
  };
  const limit = TOURNAMENT_MAX_PHASES[input.kind];
  check(result.exchanges.length >= 1 && result.exchanges.length <= limit, '합 수');
  let a = result.initialEnergy.attacker;
  let d = result.initialEnergy.defender;
  for (const [index, row] of result.exchanges.entries()) {
    check(row.phase === index + 1, '합 번호');
    check(Number.isInteger(row.attackerDamage) && row.attackerDamage >= 0, '공격 피해');
    check(Number.isInteger(row.defenderDamage) && row.defenderDamage >= 0, '수비 피해');
    a -= row.attackerDamage;
    d -= row.defenderDamage;
    check(row.attackerEnergy === a && row.defenderEnergy === d, '기력');
    if (index < result.exchanges.length - 1) check(a > 0 && d > 0, '끝난 뒤에 더 싸웠다');
  }
  check(
    result.totalDamage.attacker === result.initialEnergy.attacker - a &&
      result.totalDamage.defender === result.initialEnergy.defender - d,
    '피해 합',
  );
  const expected =
    a > 0 && d > 0
      ? 'draw'
      : a <= 0 && d <= 0
        ? input.kind === 'group'
          ? 'draw'
          : a > d
            ? 'attacker'
            : 'defender'
        : a > 0
          ? 'attacker'
          : 'defender';
  check(result.result === expected, '승패');
  if (a > 0 && d > 0) check(result.exchanges.length === limit, '무승부');
}

describe('T4-54 토너먼트 경기', () => {
  it.each(goldens)('$id: 레벨이 같으면 앞서 고정한 기력, 승패, 합 수, RNG 소비가 그대로다', (golden) => {
    const input = inputFor(golden.event, golden.h, golden.a);
    const source = createRng(golden.seed);
    const int = vi.fn((min: number, max: number) => source.int(min, max));
    const result = resolveTournamentMatch(input, { ...source, int });
    const last = result.exchanges.at(-1)!;
    expect(result.initialEnergy).toEqual({ attacker: golden.start[0], defender: golden.start[1] });
    expect([last.attackerEnergy, last.defenderEnergy]).toEqual(golden.end);
    expect(result.exchanges).toHaveLength(golden.phases);
    expect(result.result).toBe(golden.winner);
    expect(int).toHaveBeenCalledTimes(golden.calls);
    if (golden.id === 'G3') expect(result.exchanges[6]!.attackerFury).toBe(true);
    checkInvariants(input, result);
  });

  it('첫 합의 RNG 범위와 조건 순서를 지킨다', () => {
    const calls: Array<[number, number, number]> = [
      [0, 21, 21],
      [0, 21, 0],
      [0, 100, 100],
      [0, 41, 41],
      [0, 100, 100],
      [0, 400, 0],
      [0, 31, 31],
    ];
    const rng = {
      int: (min: number, max: number) => {
        const call = calls.shift();
        expect(call?.slice(0, 2)).toEqual([min, max]);
        return call![2];
      },
    } as Rng;
    const result = resolveTournamentMatch(inputFor('strength', fighter(0, 100, 0), fighter(0, 0, 0)), rng);
    expect(result.exchanges).toEqual([
      {
        phase: 1,
        attackerEnergy: 1000,
        defenderEnergy: -209,
        attackerDamage: 0,
        defenderDamage: 209,
        attackerFury: false,
        defenderFury: false,
      },
    ]);
    expect(result.result).toBe('attacker');
    expect(calls).toEqual([]);
  });

  it('조별 경기는 10합, 16강부터는 100합까지 가고 끝나지 않으면 비긴다', () => {
    for (const kind of ['group', 'knockout'] as const) {
      const input = inputFor('total', fighter(1, 0, 0), fighter(1, 0, 0), kind);
      const result = resolveTournamentMatch(input, createRng('무승부'));
      expect(result.result).toBe('draw');
      expect(result.exchanges).toHaveLength(TOURNAMENT_MAX_PHASES[kind]);
    }
  });

  it('조별 경기에서 둘이 함께 쓰러지면 비기고 16강부터는 덜 다친 쪽이 이긴다', () => {
    const input = inputFor('strength', fighter(0, 0, 0), fighter(0, 0, 0), 'group');
    expect(resolveTournamentMatch(input, createRng('함께')).result).toBe('draw');
    expect(resolveTournamentMatch({ ...input, kind: 'knockout' }, createRng('함께')).result).toBe('defender');
  });

  it('레벨 차이는 두 사람의 기력에 같은 비율로 붙는다', () => {
    const start = (a: number, d: number) =>
      resolveTournamentMatch(inputFor('strength', fighter(0, 80, 0, a), fighter(0, 60, 0, d)), createRng('레벨'))
        .initialEnergy;
    expect(start(5, 5)).toEqual({ attacker: 800, defender: 600 });
    expect(start(14, 5)).toEqual({ attacker: 880, defender: 660 });
    expect(start(5, 14)).toEqual({ attacker: 720, defender: 540 });
    expect([0, 99, 100, 999, 1000, 4000, 10_000_000].map(tournamentLevel)).toEqual([0, 0, 1, 9, 10, 20, 255]);
  });

  it.each(TOURNAMENT_EVENTS)('%s: 능력치 경계 조합에서 기력과 피해, 승패가 맞는다', (event) => {
    const values = [0, 1, 50, 100, 130];
    const rows = values.flatMap((l) => values.flatMap((s) => [0, 75].map((i) => fighter(l, s, i, l % 7))));
    for (const a of rows)
      for (const d of rows)
        for (const kind of ['group', 'knockout'] as const) {
          const input = Object.freeze(inputFor(event, a, d, kind));
          checkInvariants(input, resolveTournamentMatch(input, createRng(`${kind} 경계`)));
        }
  });

  it.each([-1, 1.5, NaN, Infinity])('능력치 %s는 거절한다', (value) => {
    expect(() => resolveTournamentMatch(inputFor('total', fighter(value, 1, 1)), createRng('x'))).toThrow();
  });
});
