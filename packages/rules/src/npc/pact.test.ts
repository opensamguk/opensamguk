import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { basicNation, initialBasicLedger } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { runGeneralTurn } from '../commands/turn';
import { applyTreatyInput } from '../diplomacy/treaty';
import type { WorldState } from '../model/world';
import { resolverForRuleFeatures } from '../ruleCommands';
import { npcAssignments } from './assignments';
import { choosePact } from './pact';

const NOW = 100;
const resolver = resolverForRuleFeatures(commandWorld())!;

/** 도시 1, 3, 4가 국가 1의 보급 도시다. 장수 3과 4가 도시 1에 있고 전쟁은 없다. */
function realm() {
  const state = commandWorld();
  delete state.nationTurns;
  state.diplomacies = [];
  for (const key of [1, 3, 4])
    Object.assign(state.cities[key]!, {
      nationId: 1,
      supplied: true,
      connections: [1, 3, 4].filter((id) => id !== key),
    });
  state.cities[2]!.connections = [];
  for (const id of [3, 4])
    Object.assign(state.generals[id]!, { nationId: 1, cityKey: 1, userId: null, officerLevel: 1, leadership: 60 });
  return state;
}
const develop = (state: WorldState, cityKey: number, ratio: number) => {
  const city = state.cities[cityKey]!;
  for (const field of ['agriculture', 'commerce', 'security', 'defence', 'wall'] as const)
    city[field] = Math.round(city[`${field}Max`] * ratio);
};
const domestic = (state: WorldState) =>
  npcAssignments(state, state.generals[1]!, NOW).filter((row) => row.score === 40);

describe('AC-INT-32-6 NPC 내정 발령', () => {
  it('다 가꾼 도시의 장수를 덜 가꾼 도시로 보내고, 더 비어 있는 도시를 자주 고른다', () => {
    const state = realm();
    develop(state, 1, 1);
    develop(state, 3, 0.2);
    develop(state, 4, 0.8);
    const rows = domestic(state).filter((row) => row.generalId === 3);
    expect(rows.map((row) => row.cityKey)).toEqual([3, 4]);
    // 비중은 (1-개발도)의 제곱이다. 0.8의 제곱과 0.2의 제곱은 16배다.
    expect(rows[0]!.weight / rows[1]!.weight).toBeCloseTo(16, 1);
    expect(rows[0]!.weight + rows[1]!.weight).toBeCloseTo(1);
  });
  it('지금 도시가 덜 가꿔졌거나 모든 도시를 다 가꿨으면 보내지 않는다', () => {
    const state = realm();
    develop(state, 1, 0.9);
    develop(state, 3, 0.2);
    develop(state, 4, 0.2);
    expect(domestic(state)).toEqual([]);
    for (const key of [1, 3, 4]) develop(state, key, 1);
    expect(domestic(state)).toEqual([]);
  });
  it('전쟁을 준비할 때는 통솔이 모자란 내정 장수만 보낸다', () => {
    const state = realm();
    develop(state, 1, 1);
    develop(state, 3, 0.2);
    develop(state, 4, 0.8);
    state.generals[4]!.leadership = 30;
    expect(new Set(domestic(state).map((row) => row.generalId))).toEqual(new Set([3, 4]));
    state.diplomacies = [{ nationA: 1, nationB: 2, state: 'WAR', untilTick: 0 }];
    expect(new Set(domestic(state).map((row) => row.generalId))).toEqual(new Set([4]));
  });
});

/** NPC 국가 1이 사람 나라 2에게서 원조를 받았다. 한 달 세입 기준은 1,000이다. */
function helped(received = 1000) {
  const state = realm();
  state.nationStrategy!.basic = initialBasicLedger();
  state.nations[1]!.isNpc = true;
  state.nations[2]!.isNpc = false;
  state.generals[1]!.userId = null;
  for (const key of [1, 3, 4]) Object.assign(state.cities[key]!, { population: 0, agriculture: 0, commerce: 0 });
  Object.assign(state.cities[1]!, { population: 100_000 });
  basicNation(state, 1).aid = { '2': { received } };
  return state;
}
const aid = (state: WorldState) => state.nationStrategy!.basic!.nations['1']!.aid!['2'];

describe('AC-INT-32-6 NPC 불가침 제의', () => {
  it('받은 원조를 주는 나라별로 적는다', () => {
    const state = helped();
    delete basicNation(state, 1).aid;
    state.nations[2]!.gold = 5000;
    const giver = Object.values(state.generals).find((general) => general.nationId === 2)!;
    giver.officerLevel = 12;
    const give = (view: WorldState) => {
      const result = resolver.run(
        view,
        { generalId: giver.id, tick: NOW, unitSet: testUnits, target: 'nation' },
        'nation_aid',
        { nationId: 1, resource: 'gold', amount: 700 },
        rngFor('aid'),
      );
      if ('code' in result) throw new Error(result.message);
      return (result.effects[0] as { state: WorldState }).state;
    };
    expect(aid(give(state))).toEqual({ received: 700 });
  });
  it('빚이 세입의 4분의 1 이상일 때만 빚에 맞춘 기간을 제의한다', () => {
    expect(choosePact(helped(1000), 1, NOW)).toEqual({ toNationId: 2, months: 24 });
    expect(choosePact(helped(250), 1, NOW)).toEqual({ toNationId: 2, months: 6 });
    expect(choosePact(helped(249), 1, NOW)).toBeNull();
    expect(choosePact(helped(1_000_000), 1, NOW)).toEqual({ toNationId: 2, months: 120 });
  });
  it('교전 중이거나 이미 갚았거나 거절당한 나라에는 제의하지 않는다', () => {
    const war = helped();
    war.diplomacies = [{ nationA: 1, nationB: 2, state: 'WAR', untilTick: 0 }];
    expect(choosePact(war, 1, NOW)).toBeNull();
    for (const patch of [{ repaid: 1000 }, { declined: true as const }, { triedUntil: NOW + 1 }]) {
      const state = helped();
      Object.assign(aid(state)!, patch);
      expect(choosePact(state, 1, NOW)).toBeNull();
    }
  });
  it('NPC 군주는 차례에 제의하고, 응답 기한이 지날 때까지 다시 제의하지 않는다', () => {
    const turn = (state: WorldState, tick: number) =>
      runGeneralTurn(
        state,
        { generalId: 1, tick, unitSet: testUnits },
        { commandKey: 'rest', args: {} },
        'pact',
        {},
        resolver,
        { offices: {} },
      );
    const first = turn(helped(), NOW);
    expect(first.nation).toMatchObject({
      commandKey: 'nation_pact',
      result: { pactOffer: { toNationId: 2, months: 24 } },
    });
    expect(first.state.diplomacies).toEqual([]);
    expect(aid(first.state)).toEqual({ received: 1000, triedUntil: NOW + 6 * TICKS_PER_MONTH });
    expect(turn(first.state, NOW + TICKS_PER_MONTH).nation?.commandKey).not.toBe('nation_pact');
    const human = helped();
    human.generals[1]!.userId = 'user';
    expect(turn(human, NOW).nation?.commandKey).not.toBe('nation_pact');
  });
  it('상대가 받아들이면 빚을 갚고, 거절하면 그 나라를 기억한다', () => {
    const state = helped();
    const answer = Object.values(state.generals).find((general) => general.nationId === 2)!;
    answer.officerLevel = 12;
    for (const nation of [1, 2]) state.nations[nation]!.gold = 100_000;
    const context = (sequence: number) => ({ tick: NOW, sequence, tradeEnabled: true, expandedEnabled: true });
    const offered = applyTreatyInput(
      state,
      {
        kind: 'treaty.propose',
        generalId: 1,
        payload: { toNationId: 2, clauses: [{ kind: 'nonAggression', months: 24 }] },
      },
      context(1),
    );
    if (!offered.ok) throw new Error(offered.result.message);
    const respond = (accept: boolean) => {
      const result = applyTreatyInput(
        offered.state,
        { kind: 'treaty.respond', generalId: answer.id, payload: { treatyId: '1', accept } },
        context(2),
      );
      if (!result.ok) throw new Error(result.result.message);
      return result.state;
    };
    expect(aid(respond(true))).toEqual({ received: 1000, repaid: 1000 });
    expect(respond(true).diplomacies).toMatchObject([{ state: 'NON_AGGRESSION' }]);
    expect(aid(respond(false))).toEqual({ received: 1000, declined: true });
  });
});
