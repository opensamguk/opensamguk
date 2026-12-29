import { describe, expect, it } from 'vitest';
import { contestInitial, contestReplay } from '../../test/contestFixture';
import { AFFAIR_KINDS, decideAffair } from '../affairs/input';
import { recruitRoom } from '../basicCommands/recruits';
import { TICKS_PER_MONTH } from '../clock/constants';
import { rngFor } from '@opensamguk/shared';
import { providedRuleData } from '../providedRuleData';
import { applyRecordedInput, initialReplayState, type RecordedInput } from '../replay';
import type { WorldState } from '../model/world';
import { runGeneralTurn } from '../commands/turn';
import { availableNpc } from '../entry/possess';
import { settleLineageMonthly } from '../lineage/monthly';
import { settleIncome } from '../monthly';
import { nationTurnCandidates } from '../npc';
import { advanceWorldEvents, decideInvasion, EVENTS_STEP_KIND, INVASION_KIND, worldEventsDue } from './feature';
import { invasionCallers, settleInvasion } from './invasion';
import { npcStats } from './people';
import { dueScenarioEvents, missingLeaders } from './scenario';
import { isClassicScenario } from './scenarios';

const M = TICKS_PER_MONTH;
function world(classic = true, npcs = 3) {
  const { state, replay, initial } = contestReplay(npcs);
  state.events!.config.classic = classic;
  return { state, replay, initial };
}
const step = (state: WorldState, tick: number) => advanceWorldEvents(state, tick).state;

describe('AC-INT-32-6 시나리오 사건', () => {
  it('나라 없이 시작하는 공백지 시나리오만 한 번짜리 사건을 쓴다', () => {
    expect(isClassicScenario({ nations: [], scenarioKey: 'san10-empty' })).toBe(true);
    expect(isClassicScenario({ nations: [], scenarioKey: '2060' })).toBe(false);
    expect(isClassicScenario(contestInitial())).toBe(false);
  });

  it('자료가 없는 옛 월드는 상태를 만들지 않는다', () => {
    const initial = contestInitial(3);
    const data = providedRuleData(initial, 60);
    delete data['world-events-v1'];
    expect(initialReplayState(initial, data).state.events).toBeUndefined();
    expect(initialReplayState(initial).state.events).toBeUndefined();
    expect(initialReplayState(initial, providedRuleData(initial, 60)).state.events).toMatchObject({ crowd: false });
  });

  it('6월이나 12월에 한 번, 사람 군주의 빈자리만큼 재야 장수가 나온다', () => {
    const { state } = world();
    expect(dueScenarioEvents(state, 4 * M).crowd).toBe(false);
    expect(dueScenarioEvents(state, 5 * M).crowd).toBe(true);
    const before = Object.keys(state.generals).length;
    const rulers = Object.values(state.generals).filter((row) => row.userId && row.officerLevel === 12);
    const members = Object.values(state.generals).filter((row) =>
      rulers.some((ruler) => ruler.nationId === row.nationId),
    ).length;
    state.events!.leaders.ids = [];
    const {
      state: next,
      effects: { news },
    } = advanceWorldEvents(state, 5 * M);
    const born = Object.values(next.generals)
      .slice(before)
      .filter((row) => row.nationId === null);
    expect(born).toHaveLength(10 + rulers.length * 10 - members);
    expect(news).toHaveLength(1);
    for (const general of born) {
      expect(general).toMatchObject({ userId: null, officerLevel: 0, gold: 1000, rice: 1000, crew: 0 });
      expect(general.leadership + general.strength + general.intel).toBe(150);
      expect(general.age).toBeGreaterThanOrEqual(20);
      expect(general.experience).toBe(general.age * 100);
    }
    expect(new Set(Object.values(next.generals).map((row) => row.name)).size).toBe(Object.keys(next.generals).length);
    expect(dueScenarioEvents(next, 11 * M).crowd).toBe(false);
    // 같은 시드는 같은 장수를 낳는다.
    expect(step(state, 5 * M)).toEqual(next);
  });

  it('역사 시나리오에는 대량 등장도 국가 등장도 없다', () => {
    const { state } = world(false);
    expect(dueScenarioEvents(state, 5 * M)).toEqual({ crowd: false, nations: false });
    expect(dueScenarioEvents(state, 12 * M)).toEqual({ crowd: false, nations: false });
  });

  it('이듬해 1월에 사람 나라에서 떨어진 빈 도시마다 NPC 나라가 선다', () => {
    const { state } = world();
    const cities = Object.values(state.cities);
    const template = cities[0]!;
    // 1-2-3-4-5-6-7 한 줄로 이은 지도다. 1번만 사람 나라의 도시다.
    state.cities = Object.fromEntries(
      Array.from({ length: 7 }, (_, index) => {
        const cityKey = index + 1;
        const connections = [cityKey - 1, cityKey + 1].filter((key) => key >= 1 && key <= 7);
        return [
          cityKey,
          {
            ...structuredClone(template),
            cityKey,
            name: `성${cityKey}`,
            level: 5,
            region: 1,
            connections,
            nationId: cityKey === 1 ? 1 : null,
          },
        ];
      }),
    );
    for (const general of Object.values(state.generals)) general.cityKey = 1;
    delete state.nations[2];
    for (const general of Object.values(state.generals)) if (general.nationId === 2) general.nationId = null;
    state.nations[1]!.capitalCityKey = 1;
    state.diplomacies = [];
    for (const key of ['cityResources', 'logistics', 'governance', 'cityScale', 'campaign'] as const)
      delete (state as unknown as Record<string, unknown>)[key];
    expect(dueScenarioEvents(state, 12 * M).nations).toBe(true);
    const next = step(state, 12 * M);
    const created = Object.values(next.nations).filter((nation) => nation.id > 2);
    expect(created.length).toBeGreaterThan(0);
    const seats = created.map((nation) => nation.capitalCityKey!).sort((a, b) => a - b);
    expect(seats.every((key) => key >= 4)).toBe(true);
    for (const [index, key] of seats.entries()) if (index) expect(key - seats[index - 1]!).toBeGreaterThanOrEqual(2);
    for (const nation of created) {
      const people = Object.values(next.generals).filter((row) => row.nationId === nation.id);
      expect(nation).toMatchObject({ level: 2, gold: 0, rice: 2000, isNpc: true });
      expect(people.filter((row) => row.officerLevel === 12)).toHaveLength(1);
      expect(next.cities[nation.capitalCityKey!]).toMatchObject({ nationId: nation.id, trust: 100 });
    }
    expect(dueScenarioEvents(next, 12 * M).nations).toBe(false);
  });

  it('작위마다 정한 수만큼 NPC 부대장을 붙이고, 부대원이 있을 때만 집합한다', () => {
    const { state } = world(false);
    state.nations[1]!.level = 3;
    state.nations[2]!.level = 0;
    expect(missingLeaders(state)).toEqual([{ nationId: 1, count: 3 }]);
    expect(worldEventsDue(state, M)).toBe(true);
    const next = step(state, M);
    const { ids } = next.events!.leaders;
    expect(ids).toHaveLength(3);
    expect(next.generals[ids[0]!]).toMatchObject({ name: '부대장 1', nationId: 1, leadership: 10, gold: 0, crew: 0 });
    expect(missingLeaders(next)).toEqual([]);
    expect(worldEventsDue(next, 2 * M)).toBe(false);
    const run = (from: WorldState) => {
      const offices = contestReplay(3).replay.offices!;
      return runGeneralTurn(
        from,
        { generalId: ids[0]!, tick: 2 * M },
        { commandKey: 'rest', args: {} },
        'seed',
        {},
        undefined,
        { offices },
      );
    };
    expect(run(next).commandKey).toBe('rest');
    const troop = next.ext!.troop as unknown as { troops: Record<string, { members: number[] }> };
    troop.troops[ids[0]!]!.members = [1];
    next.generals[1]!.cityKey = 2;
    const gathered = run(next);
    expect(gathered.commandKey).toBe('troop_gather');
    // 있던 도시를 빼앗기면 모으기를 되풀이하지 않고 수도로 돌아간다.
    const lost = structuredClone(next);
    lost.generals[ids[0]!]!.cityKey = 2;
    const back = run(lost);
    expect(back.commandKey).toBe('return');
    expect(back.state.generals[ids[0]!]!.cityKey).toBe(lost.nations[1]!.capitalCityKey);
    // 나라가 합쳐져 부대가 흩어진 부대장은 세지 않는다.
    const broken = structuredClone(next);
    delete (broken.ext!.troop as unknown as { troops: Record<string, unknown> }).troops[ids[2]!];
    expect(missingLeaders(broken)).toEqual([{ nationId: 1, count: 1 }]);
    // 모자란 만큼만 다시 채우고 번호는 이어 간다.
    next.generals[ids[1]!]!.removedAt = 1;
    const refilled = step(next, 2 * M).events!.leaders;
    expect(refilled).toMatchObject({ next: 5 });
    expect(refilled.ids).toHaveLength(3);
  });

  it('부대장은 군주를 잇지 않고, 봉급과 포상과 빙의에서 빠진다', () => {
    const { state, replay } = world(false);
    state.nations[1]!.level = 3;
    const next = step(state, M);
    const { ids } = next.events!.leaders;
    expect(ids).toHaveLength(3);
    for (const id of ids) {
      expect(availableNpc(next, id, M)).toBe(false);
      next.generals[id]!.nextTurnTick = 9 * M;
    }
    // 봉급은 부대장이 없을 때와 같다.
    const january = { year: next.startYear + 1, month: 1 };
    const alone = structuredClone(next);
    for (const id of ids) delete alone.generals[id];
    const paid = settleIncome(next, january);
    const same = settleIncome(alone, january);
    expect(paid.nations[1]!.gold).toBe(same.nations[1]!.gold);
    for (const id of ids) expect(paid.generals[id]!.gold).toBe(0);
    for (const id of Object.keys(alone.generals).map(Number))
      expect(paid.generals[id]!.gold).toBe(same.generals[id]!.gold);

    // 국고가 넉넉해도 금이 가장 적은 부대장에게 포상하지 않는다.
    const ruler = Object.values(next.generals).find((row) => row.nationId === 1 && row.officerLevel === 12)!;
    next.nations[1]!.gold = next.nations[1]!.rice = 1_000_000;
    const rewards = nationTurnCandidates(next, ruler, { tick: M }).filter((row) => row.key === 'nation_reward');
    for (const row of rewards) expect(ids).not.toContain((row.args as { generalId: number }).generalId);

    // 군주가 떠나도 부대장은 자리를 잇지 않는다.
    for (const general of Object.values(next.generals))
      if (general.nationId === 1 && !ids.includes(general.id)) general.nationId = null;
    ruler.officerLevel = 0;
    const settled = settleLineageMonthly(next, next.lineage!.monthlyTick + M, replay.lineageResources!);
    expect(settled.effects.rulers).toContainEqual({ nationId: 1, generalId: null });
    for (const id of ids) expect(settled.state.generals[id]!.officerLevel).toBe(1);
  });

  it('무장은 무력, 지장은 지력이 가장 높다', () => {
    for (let seed = 0; seed < 50; seed++) {
      const warrior = npcStats(rngFor('s', seed), ['strength']);
      const scholar = npcStats(rngFor('s', seed), ['intel']);
      expect(warrior.strength).toBeGreaterThanOrEqual(65);
      expect(warrior.strength).toBeLessThanOrEqual(75);
      expect(scholar.intel).toBe(warrior.strength);
      expect(warrior.leadership + warrior.strength + warrior.intel).toBe(150);
    }
  });

  it('재생이 같은 상태를 만들고, 기록과 다른 달은 거절한다', () => {
    const { state, replay } = world(false);
    state.nations[1]!.level = 2;
    replay.monthlyTick = M;
    const input: RecordedInput = {
      sequence: 1,
      tick: M,
      generalId: null,
      kind: EVENTS_STEP_KIND,
      status: 'APPLIED',
      payload: { tick: M },
      result: { tick: M },
    };
    const next = applyRecordedInput(replay, input);
    const id = next.state.events!.leaders.ids[0]!;
    expect(next.turns[id]).toHaveLength(30);
    expect(next.revisions[id]).toBe(0);
    expect(applyRecordedInput(replay, input)).toEqual(next);
    expect(() => applyRecordedInput({ ...replay, monthlyTick: 2 * M }, input)).toThrow('월 정산');
  });
});

describe('AC-INT-32-6 통일 뒤 이민족', () => {
  /** 나라 1이 모든 도시를 가졌고 도시 둘은 이민족의 땅이다. */
  function unified() {
    const { state, replay } = world(false, 20);
    const keys = Object.keys(state.cities).map(Number);
    for (const city of Object.values(state.cities)) city.nationId = 1;
    for (const general of Object.values(state.generals)) if (general.nationId === 2) general.nationId = 1;
    state.generals[2]!.officerLevel = 5;
    delete state.nations[2];
    state.diplomacies = [];
    state.cities[keys.at(-1)!]!.level = 4;
    return { state, replay, seat: keys.at(-1)! };
  }

  it('통일한 나라에서 관직이 높은 사람 둘만 한 번 부를 수 있다', () => {
    const { state } = unified();
    state.generals[3]!.nationId = 1;
    state.generals[3]!.officerLevel = 6;
    expect(invasionCallers(state, 1)).toEqual([1, 3]);
    const ask = (id: number, winner: number | null = 1, level: unknown = 'easy') =>
      decideInvasion(state, winner, id, { level }, 5 * M);
    expect(ask(2)).toMatchObject({ ok: false, code: 'BAD_STATE' });
    expect(ask(1, null)).toMatchObject({ ok: false });
    expect(ask(1, 1, 'none')).toMatchObject({ ok: false, code: 'BAD_INPUT' });
    const done = ask(3);
    expect(done).toMatchObject({ ok: true });
    if (done.ok) expect(decideInvasion(done.state, 1, 1, { level: 'hard' }, 6 * M)).toMatchObject({ ok: false });
  });

  it('이민족 도시마다 나라를 세우고 모든 나라에 선전포고한다', () => {
    const { state, seat } = unified();
    const done = decideInvasion(state, 1, 1, { level: 'hard' }, 5 * M);
    if (!done.ok) throw new Error(done.message);
    const next = done.state;
    const [id] = next.events!.invasion!.nationIds;
    const people = Object.values(next.generals).filter((row) => row.nationId === id);
    // 살아 있는 장수의 두 배다.
    expect(people).toHaveLength(Object.keys(state.generals).length * 2);
    expect(next.nations[id!]).toMatchObject({ level: 2, gold: 9_999_999, tech: 15_000, capitalCityKey: seat });
    expect(next.cities[seat]).toMatchObject({ nationId: id, defenceMax: 100_000, wallMax: 10_000 });
    expect(next.diplomacies).toContainEqual({ nationA: 1, nationB: id, state: 'DECLARED', untilTick: 29 * M });
    expect(next.generals[1]).toMatchObject({ gold: 999_999, rice: 999_999 });
    expect(Object.values(next.generals).filter((row) => row.nationId === 1 && row.cityKey === seat)).toEqual([]);
    expect(done.news).toHaveLength(2);
  });

  it('이민족이 사라지면 이기고, 이민족만 남으면 진다', () => {
    const { state } = unified();
    const done = decideInvasion(state, 1, 1, { level: 'easy' }, 5 * M);
    if (!done.ok) throw new Error(done.message);
    const [id] = done.state.events!.invasion!.nationIds;
    expect(worldEventsDue(done.state, 4 * M)).toBe(false);
    expect(worldEventsDue(done.state, 5 * M)).toBe(true);
    const lost = structuredClone(done.state);
    delete lost.nations[1];
    settleInvasion(lost, { news: [] });
    expect(lost.events!.invasion!.won).toBe(false);
    const won = structuredClone(done.state);
    won.diplomacies = [];
    settleInvasion(won, { news: [] });
    // 전쟁이 없는 이민족 나라는 흩어지지만 빈 도시가 남아 아직 끝나지 않는다.
    expect(won.nations[id!]).toBeUndefined();
    expect(won.events!.invasion!.won).toBeNull();
    for (const city of Object.values(won.cities)) city.nationId = 1;
    settleInvasion(won, { news: [] });
    expect(won.events!.invasion!.won).toBe(true);
    expect(worldEventsDue(won, 9 * M)).toBe(false);
  });

  it('장수를 만들 자리가 이민족 도시보다 적으면 부르기 전에 거절한다', () => {
    const { state } = unified();
    const room = recruitRoom(state);
    const template = state.generals[4]!;
    for (let index = 0; index < room; index++) {
      const id = 10_000 + index;
      state.generals[id] = { ...template, id, name: `채움${id}` };
    }
    expect(recruitRoom(state)).toBe(0);
    expect(decideInvasion(state, 1, 1, { level: 'easy' }, 5 * M)).toMatchObject({
      ok: false,
      message: '이민족 장수를 만들 자리가 없습니다.',
    });
  });

  it('이민족이 일어날 도시가 하나도 없으면 거절한다', () => {
    const { state, seat } = unified();
    // 통일한 나라에 이민족 도시 말고는 수도를 옮길 곳이 없다.
    for (const city of Object.values(state.cities)) if (city.cityKey !== seat) city.kind = 'PASS';
    state.nations[1]!.capitalCityKey = seat;
    expect(decideInvasion(state, 1, 1, { level: 'easy' }, 5 * M)).toMatchObject({
      ok: false,
      message: '이민족이 일어날 도시가 없습니다.',
    });
  });

  it('수도가 없는 방랑군 장수는 이민족 도시에 있어도 그 자리에 머문다', () => {
    const { state, seat } = unified();
    state.nations[3] = { ...structuredClone(state.nations[1]!), id: 3, name: '방랑군', level: 0, capitalCityKey: null };
    state.nationLifecycle!.nations['3'] = { sinceTick: 0 };
    Object.assign(state.generals[4]!, { nationId: 3, officerLevel: 12, cityKey: seat });
    const done = decideInvasion(state, 1, 1, { level: 'easy' }, 5 * M);
    if (!done.ok) throw new Error(done.message);
    expect(done.state.generals[4]!.cityKey).toBe(seat);
  });

  it('싸움이 끝나면 아직 못 받은 유니크 값을 돌려주고 더 팔지 않는다', () => {
    const { state, replay } = unified();
    const done = decideInvasion(state, 1, 1, { level: 'easy' }, 5 * M);
    if (!done.ok) throw new Error(done.message);
    done.state.events!.uniqueOrders = [{ generalId: 1, userId: 'user-1' }];
    done.state.diplomacies = [];
    for (const city of Object.values(done.state.cities)) city.nationId = 1;
    const ended = advanceWorldEvents(done.state, 5 * M);
    expect(ended.state.events!.invasion!.won).toBe(true);
    expect(ended.state.events!.uniqueOrders).toEqual([]);
    expect(ended.effects.heritage).toMatchObject([{ userId: 'user-1', kind: 'UNIQUE_REFUND', delta: 3000 }]);
    expect(
      decideAffair({ ...replay, state: ended.state }, 1, AFFAIR_KINDS.buyUnique, {}, { tick: 5 * M }),
    ).toMatchObject({ ok: false });
  });

  it('부른 기록을 재생하면 같은 상태가 나온다', () => {
    const { state, replay } = unified();
    const done = decideInvasion(state, 1, 1, { level: 'normal' }, 5);
    if (!done.ok) throw new Error(done.message);
    const next = applyRecordedInput(replay, {
      sequence: 1,
      tick: 5,
      generalId: 1,
      kind: INVASION_KIND,
      status: 'APPLIED',
      payload: { level: 'normal' },
      result: { tick: 5, winnerNationId: 1 },
    });
    expect(Object.keys(next.state.generals)).toEqual(Object.keys(done.state.generals));
    expect(next.state.events).toEqual(done.state.events);
    expect(Object.keys(next.turns)).toHaveLength(Object.keys(next.state.generals).length);
  });
});
