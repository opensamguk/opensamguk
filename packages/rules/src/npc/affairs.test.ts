import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { basicGeneral, initialBasicLedger, type NationDelegation } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { runGeneralTurn } from '../commands/turn';
import type { WorldState } from '../model/world';
import { playerAutoplayWindow } from '../policy';
import type { RecordedInput, ReplayState } from '../replay';
import { resolverForRuleFeatures } from '../ruleCommands';
import { appointCourt, chooseFinanceRates, isAffairsMonth, runRulerAffairs } from './affairs';
import { applyNationDelegation, delegatedNationCommands, nationDelegation, NATION_DELEGATION_KIND } from './delegation';

const month = (count: number) => count * TICKS_PER_MONTH;
const MARCH = month(2) + 100;
/** 장수 1이 다스리는 국가 1에 장수 3~7이 있다. */
function court(level = 2) {
  const state = commandWorld();
  delete state.nationTurns;
  state.nations[1]!.level = level;
  for (const id of [3, 4, 5, 6, 7])
    state.generals[id] = {
      ...structuredClone(state.generals[id <= 4 ? id : 4]!),
      id,
      name: `장수${id}`,
      nationId: 1,
      cityKey: 1,
      officerLevel: 1,
      leadership: 80 - id,
      strength: 60,
      intel: 60,
    };
  const sources = state.campaign!.sources as Record<string, unknown>;
  for (const id of [5, 6, 7]) sources[id] = structuredClone(sources[4]);
  return state;
}
const officers = (state: WorldState) =>
  Object.fromEntries(
    Object.values(state.generals)
      .filter((general) => general.nationId === 1 && general.officerLevel >= 5)
      .map((general) => [general.officerLevel, general.id]),
  );

describe('AC-INT-32-6 군주의 수뇌 임명', () => {
  it('분기 끝 달에만 하고 국가 등급이 연 자리까지 능력을 갖춘 장수로 채운다', () => {
    expect([1, 2, 3, 4, 5, 6, 9, 12].map((value) => isAffairsMonth(month(value - 1)))).toEqual([
      false,
      false,
      true,
      false,
      false,
      true,
      true,
      true,
    ]);
    const state = court();
    // 10은 무력 70, 9는 지력 70이 필요하다.
    state.generals[5]!.strength = 75;
    state.generals[7]!.intel = 75;
    const result = appointCourt(state, 1, MARCH, 'seed');
    expect(officers(result.state)).toEqual({ 12: 1, 11: 5, 9: 7 });
    expect(result.logs.map(({ generalId, commandKey }) => [generalId, commandKey])).toEqual([
      [5, 'personnel.appoint'],
      [7, 'personnel.appoint'],
    ]);
    // 등급이 낮으면 참모 한 자리만 연다.
    expect(officers(appointCourt(court(0), 1, MARCH, 'seed').state)).toEqual({ 12: 1, 11: 3 });
    expect(officers(runRulerAffairs(state, 1, month(3), 'seed', { promotion: true, finance: true }).state)).toEqual({
      12: 1,
    });
  });
  it('활동 중인 사람을 참모로 먼저 앉히고 사람 수뇌는 바꾸지 않는다', () => {
    const state = court();
    state.generals[6]!.userId = 'human-6';
    state.generals[7]!.userId = 'human-7';
    state.generals[3]!.officerLevel = 11;
    const activity = { lastActiveTicks: { 6: MARCH - month(1), 7: 0 }, turnTermMinutes: 240 };
    const first = appointCourt(state, 1, MARCH, 'seed', activity);
    expect(officers(first.state)[11]).toBe(6);
    expect(first.state.generals[3]!.officerLevel).toBe(1);
    // 자리에 앉은 사람은 열에 하나의 교체 대상도 아니다.
    for (let i = 0; i < 40; i++)
      expect(officers(appointCourt(first.state, 1, MARCH, `seed-${i}`, activity).state)[11]).toBe(6);
    // 오래 접속하지 않은 사람만 있으면 NPC를 앉힌다.
    state.generals[6]!.userId = null;
    state.generals[3]!.officerLevel = 1;
    expect(officers(appointCourt(state, 1, MARCH, 'seed', activity).state)[11]).toBe(3);
  });
  it('NPC 수뇌는 열에 하나꼴로 더 나은 장수와 바뀐다', () => {
    const state = court(0);
    state.generals[7]!.officerLevel = 11;
    const replaced = Array.from({ length: 200 }, (_, i) =>
      officers(appointCourt(state, 1, MARCH, `seed-${i}`).state)[11] === 3 ? 1 : 0,
    ).reduce<number>((sum, value) => sum + value, 0);
    expect(replaced).toBeGreaterThan(8);
    expect(replaced).toBeLessThan(35);
  });
});

describe('AC-INT-32-6 군주의 세율과 지급률', () => {
  it('도시가 찰수록 세율을 올리고 보급되는 도시가 없으면 15%로 둔다', () => {
    const state = court();
    const city = state.cities[1]!;
    const fill = (ratio: number) => {
      for (const field of ['population', 'agriculture', 'commerce', 'security', 'defence', 'wall'] as const)
        city[field] = Math.round(city[`${field}Max`] * ratio);
    };
    state.cities[4]!.nationId = null;
    const tax = (ratio: number) => {
      fill(ratio);
      return chooseFinanceRates(state, 1, MARCH).taxPercent;
    };
    expect([0.4, 0.6, 0.8, 0.99].map(tax)).toEqual([10, 15, 20, 25]);
    city.supplied = false;
    expect(chooseFinanceRates(state, 1, MARCH)).toEqual({ taxPercent: 15, salaryPercent: 50 });
  });
  it('AC-INT-32-6 봉급을 받지 않는 부대장은 지급률을 셈할 때 넣지 않는다', () => {
    const state = court();
    state.nations[1]!.gold = 0;
    const rate = (world: WorldState) => chooseFinanceRates(world, 1, month(5)).salaryPercent;
    const everyone = rate(state);
    const without = structuredClone(state);
    for (const id of [5, 6, 7]) without.generals[id]!.removedAt = 0;
    const led = structuredClone(state);
    led.events = { leaders: { next: 4, ids: [5, 6, 7] } } as unknown as NonNullable<WorldState['events']>;
    expect(rate(led)).toBe(rate(without));
    expect(rate(led)).toBeGreaterThan(everyone);
  });
  it('지급률은 20%와 200% 사이에서 세입과 국고를 따른다', () => {
    const state = court();
    state.nations[1]!.gold = state.nations[1]!.rice = 0;
    state.cities[1]!.commerce = state.cities[1]!.agriculture = 0;
    expect(chooseFinanceRates(state, 1, month(5)).salaryPercent).toBe(20);
    state.nations[1]!.gold = 10_000_000;
    expect(chooseFinanceRates(state, 1, month(5)).salaryPercent).toBe(200);
    // 9월에는 10월에 들어올 쌀을 본다.
    expect(chooseFinanceRates(state, 1, month(8)).salaryPercent).toBe(20);
  });
});

describe('AC-INT-32-6 군주 업무 위임', () => {
  const all: NationDelegation = { nation: true, war: true, promotion: true, finance: true, capital: true };
  const term = 60;
  const away = playerAutoplayWindow(0, term);
  function humanCourt(delegation?: NationDelegation) {
    const state = court();
    state.nations[1]!.isNpc = false;
    state.generals[1]!.userId = 'human-1';
    state.nationStrategy = { ...state.nationStrategy!, basic: initialBasicLedger() };
    if (delegation) basicGeneral(state, 1).delegation = delegation;
    return state;
  }
  const affairsTick = (from: number) => {
    let tick = from;
    while (!isAffairsMonth(tick)) tick += TICKS_PER_MONTH;
    return tick;
  };
  const turn = (state: WorldState, tick: number) =>
    runGeneralTurn(
      state,
      { generalId: 1, tick, unitSet: testUnits },
      { commandKey: 'rest', args: {}, explicit: true },
      'seed',
      {
        activity: { lastActiveTick: 0, turnTermMinutes: term },
        court: { lastActiveTicks: {}, turnTermMinutes: term },
      },
      resolverForRuleFeatures(state),
      { offices: {} },
    );
  it('자리를 비운 기간에만 맡긴 일을 한다', () => {
    const tick = affairsTick(away.startsAtTick);
    const done = turn(humanCourt(all), tick);
    expect(done.state.nations[1]!.financeRates).toBeDefined();
    expect(officers(done.state)[11]).toBe(3);
    expect(done.personnel!.logs.length).toBeGreaterThan(0);
    // 접속하는 동안에는 군주가 직접 한다.
    const present = turn(humanCourt(all), affairsTick(0));
    expect(present.state.nations[1]!.financeRates).toBeUndefined();
    expect(present.nation!.commandKey).toBe('nation_rest');
    // 전체를 끄면 다른 항목도 하지 않는다.
    const off = turn(humanCourt({ ...all, nation: false }), tick);
    expect(off.state.nations[1]!.financeRates).toBeUndefined();
    expect(off.nation!.commandKey).toBe('nation_rest');
    // 기본값은 임명과 세율을 맡기지 않는다.
    const basic = turn(humanCourt(), tick);
    expect(basic.state.nations[1]!.financeRates).toBeUndefined();
    expect(officers(basic.state)[11]).toBeUndefined();
  });
  it('국가 명령은 맡긴 것만 고르고 예약한 명령을 덮어쓰지 않는다', () => {
    expect(delegatedNationCommands(all)).toEqual([
      'nation_reward',
      'nation_assign',
      'nation_declare',
      'nation_capital',
    ]);
    expect(delegatedNationCommands({ ...all, war: false, capital: false })).toEqual(['nation_reward', 'nation_assign']);
    expect(delegatedNationCommands({ ...all, nation: false })).toEqual([]);
    const state = humanCourt(all);
    state.officeTurns = {
      1: {
        12: Array.from({ length: 12 }, () => ({
          commandKey: 'nation_reward',
          args: { generalId: 3, resource: 'gold', amount: 100 },
        })),
      },
    };
    expect(turn(state, affairsTick(away.startsAtTick)).nation!.commandKey).toBe('nation_reward');
  });
  it('군주의 기록만 원장에 반영한다', () => {
    const replay = { state: humanCourt(), turns: {}, revisions: {}, monthlyTick: 0 } as ReplayState;
    expect(nationDelegation(replay.state, 1)).toEqual({
      nation: true,
      war: false,
      promotion: false,
      finance: false,
      capital: false,
    });
    const payload = { nationId: 1, delegation: all };
    const input = (generalId: number): RecordedInput => ({
      sequence: 1,
      tick: 0,
      generalId,
      kind: NATION_DELEGATION_KIND,
      status: 'APPLIED',
      payload,
      result: payload,
    });
    expect(nationDelegation(applyNationDelegation(replay, input(1)).state, 1)).toEqual(all);
    expect(() => applyNationDelegation(replay, input(3))).toThrow('군주 업무 위임');
  });
});
