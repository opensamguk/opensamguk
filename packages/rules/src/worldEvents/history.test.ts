import { describe, expect, it } from 'vitest';
import { contestInitial } from '../../test/contestFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import type { WorldState } from '../model/world';
import { providedRuleData } from '../providedRuleData';
import { applyRecordedInput, initialReplayState } from '../replay';
import { advanceWorldEvents, EVENTS_STEP_KIND, worldEventsDue } from './feature';
import { historyConfig } from './history';
import { HISTORY_CITIES, HISTORY_EVENTS, HISTORY_PEOPLE } from './historyCatalog';
import { readWorldEvents, worldEventsConfigSchema } from './state';

const M = TICKS_PER_MONTH;
const birth = new Map(HISTORY_PEOPLE);
type Cast = readonly [name: string, nation: 1 | 2 | null];
/** 앞사람부터 나라마다 첫 사람이 군주다. 도시는 하나씩 갖고 서로 맞닿아 있다. */
function world(startYear: number, cast: readonly Cast[], human?: string) {
  const initial = contestInitial(Math.max(0, cast.length - 3));
  const template = initial.generals[0]!;
  const ruled = new Set<number>();
  initial.startYear = startYear;
  initial.generals = cast.map(([name, nationId], index) => {
    const ruler = nationId !== null && !ruled.has(nationId);
    if (nationId !== null) ruled.add(nationId);
    return {
      ...template,
      id: index + 1,
      name,
      nationId,
      sex: 'MALE' as const,
      cityKey: nationId ?? 1,
      officerLevel: nationId === null ? 0 : ruler ? 12 : 1,
      birthYear: birth.get(name)!,
      deathYear: 300,
      activeFromYear: 180,
    };
  });
  const data = providedRuleData(initial, 60);
  const replay = initialReplayState(initial, data);
  const id = (name: string) => cast.findIndex(([row]) => row === name) + 1;
  if (human) replay.state.generals[id(human)]!.userId = 'user';
  const at = (state: WorldState, name: string) => state.generals[id(name)]!;
  return { initial, data, replay, state: replay.state, id, at };
}
const month = (startYear: number, year: number, value: number) => ((year - startYear) * 12 + value - 1) * M;
const done = (state: WorldState) => state.events!.history;

describe('AC-INT-32-10 역사 사건', () => {
  it('표의 번호가 겹치지 않고, 이름과 도시와 앞 사건을 모두 찾을 수 있다', () => {
    const ids = HISTORY_EVENTS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(birth.size).toBe(HISTORY_PEOPLE.length);
    for (const event of HISTORY_EVENTS) {
      const [from, to] = [event.from, event.to].map(([year, value]) => year * 12 + value);
      expect(from, event.id).toBeLessThanOrEqual(to!);
      expect(event.lines.length, event.id).toBeGreaterThan(0);
      for (const [kind, a, b] of event.when) {
        if (kind === '뒤이어') expect(ids.indexOf(a), event.id).toBeLessThan(ids.indexOf(event.id));
        else expect(birth.has(a), `${event.id} ${a}`).toBe(true);
        if (kind === '차지') expect(HISTORY_CITIES, event.id).toContain(b);
        else if (b !== undefined) expect(birth.has(b), `${event.id} ${b}`).toBe(true);
      }
      for (const [kind, a, b] of event.then) {
        expect(birth.has(a), `${event.id} ${a}`).toBe(true);
        if (kind === '점령') expect(HISTORY_CITIES, event.id).toContain(b);
        else if (b !== undefined) expect(birth.has(b), `${event.id} ${b}`).toBe(true);
      }
      for (const [speaker] of event.lines) expect(birth.has(speaker), `${event.id} ${speaker}`).toBe(true);
    }
  });

  it('글에 가운뎃점과 한자가 없고 문장으로 끝난다', () => {
    for (const event of HISTORY_EVENTS)
      for (const text of [event.title, event.text, ...event.lines.map(([, line]) => line)])
        expect(text, event.id).not.toMatch(/[·\u3400-\u9fff]/u);
    for (const event of HISTORY_EVENTS) {
      expect(event.text, event.id).toMatch(/니다\.$/);
      for (const [, line] of event.lines) expect(line, event.id).toMatch(/[.!?]$/);
    }
  });

  it('때와 조건이 맞으면 한 번만 일어나고 기록과 대사와 연감을 남긴다', () => {
    const { state, at, id } = world(200, [
      ['원소', 1],
      ['안량', 1],
      ['조조', 2],
      ['관우', 2],
    ]);
    const tick = month(200, 200, 2);
    expect(worldEventsDue(state, tick)).toBe(true);
    const { state: next, effects } = advanceWorldEvents(state, tick);
    expect(done(next)).toContain('yan-liang');
    expect(next.lineage!.persons[id('안량')]!.exit).toMatchObject({ cause: 'DIED', tick });
    expect(at(next, '안량').nationId).toBeNull();
    expect(effects.news.some((text) => text.startsWith('【백마 싸움】'))).toBe(true);
    expect(effects.news.some((text) => text.startsWith('관우: “'))).toBe(true);
    expect(effects.logs.map((row) => row.generalId)).toContain(id('관우'));
    expect(new Set(effects.history!.map((row) => row.nationId))).toEqual(new Set([1, 2]));
    // 시드와 상태가 같으면 결과도 같다.
    expect(advanceWorldEvents(state, tick)).toEqual({ state: next, effects });
    expect(advanceWorldEvents(next, tick + M).state.events!.history!.filter((row) => row === 'yan-liang')).toHaveLength(
      1,
    );
  });

  it('AC-INT-32-10 효과로만 움직인 장수와 그 나라에도 기록을 남긴다', () => {
    const { state, id, at } = world(214, [
      ['유비', 1],
      ['장로', 2],
      ['마대', 2],
      ['마초', null],
      ['조조', null],
    ]);
    const { state: next, effects } = advanceWorldEvents(state, month(214, 214, 4));
    expect(done(next)).toContain('ma-chao-joins');
    expect(at(next, '마대').nationId).toBe(1);
    const mine = <T extends { text: string }>(rows: readonly T[] = []) =>
      rows.filter((row) => row.text.startsWith('【마초의 귀순】'));
    expect(mine(effects.logs).map((row) => row.generalId)).toContain(id('마대'));
    expect(mine(effects.history).map((row) => row.nationId)).toEqual([1, 2]);
  });

  it('혼인할 수 없는 두 사람의 혼인 사건은 통째로 일어나지 않는다', () => {
    const tick = month(209, 209, 10);
    const wed = (sex: 'MALE' | 'FEMALE') => {
      const cast = world(209, [
        ['유비', 1],
        ['손권', 2],
        ['손부인', 2],
      ]);
      cast.at(cast.state, '손부인').sex = sex;
      return { ...cast, next: advanceWorldEvents(cast.state, tick).state };
    };
    const held = wed('FEMALE');
    expect(done(held.next)).toContain('lady-sun');
    expect(held.next.lineage!.marriages).toMatchObject([{ a: held.id('유비'), b: held.id('손부인') }]);
    const refused = wed('MALE');
    expect(done(refused.next)).not.toContain('lady-sun');
    expect(refused.at(refused.next, '손부인').nationId).toBe(2);
    expect(refused.next.diplomacies.filter((row) => row.state === 'NON_AGGRESSION')).toEqual(
      refused.state.diplomacies.filter((row) => row.state === 'NON_AGGRESSION'),
    );
  });

  it('때가 아니거나, 소속이 다르거나, 시나리오보다 앞선 사건은 일어나지 않는다', () => {
    const cast: Cast[] = [
      ['원소', 1],
      ['안량', 1],
      ['조조', 2],
      ['관우', 2],
    ];
    const early = world(199, cast);
    expect(done(advanceWorldEvents(early.state, month(199, 200, 1)).state)).not.toContain('yan-liang');
    const late = world(201, cast);
    expect(done(advanceWorldEvents(late.state, month(201, 201, 2)).state)).not.toContain('yan-liang');
    const apart = world(200, [
      ['원소', 1],
      ['안량', 1],
      ['관우', 1],
      ['조조', 2],
    ]);
    expect(done(advanceWorldEvents(apart.state, month(200, 200, 2)).state)).not.toContain('yan-liang');
  });

  it('나라가 넘어가면 도시와 장수와 금이 함께 옮겨지고 옛 나라는 사라진다', () => {
    const { state, at } = world(191, [
      ['원소', 1],
      ['한복', 2],
      ['순욱', 2],
    ]);
    const gold = state.nations[1]!.gold + state.nations[2]!.gold;
    const { state: next } = advanceWorldEvents(state, month(191, 191, 6));
    expect(done(next)).toContain('jizhou');
    expect(Object.keys(next.nations)).toEqual(['1']);
    expect(next.nations[1]!.gold).toBe(gold);
    expect(at(next, '한복')).toMatchObject({ nationId: 1, officerLevel: 1 });
    expect(next.cities[2]!.nationId).toBe(1);
  });

  it('군주가 죽는 사건은 뒤를 이을 사람을 먼저 세운다', () => {
    const { state, at, id } = world(200, [
      ['손책', 1],
      ['손권', 1],
      ['조조', 2],
    ]);
    const { state: next } = advanceWorldEvents(state, month(200, 200, 4));
    expect(at(next, '손권')).toMatchObject({ nationId: 1, officerLevel: 12 });
    expect(next.lineage!.persons[id('손책')]!.exit).toMatchObject({ cause: 'DIED' });
    expect(next.nations[1]).toMatchObject({ capitalCityKey: 1, isNpc: true });
  });

  it('사람이 맡은 장수와 사람이 든 나라는 옮기거나 없애지 않는다', () => {
    const cast: Cast[] = [
      ['원소', 1],
      ['한복', 2],
      ['순욱', 2],
    ];
    for (const human of ['원소', '한복', '순욱']) {
      const { state } = world(191, cast, human);
      const { state: next } = advanceWorldEvents(state, month(191, 191, 6));
      expect(done(next), human).not.toContain('jizhou');
      expect(Object.keys(next.nations)).toEqual(['1', '2']);
    }
    const { state } = world(
      200,
      [
        ['원소', 1],
        ['안량', 1],
        ['조조', 2],
        ['관우', 2],
      ],
      '안량',
    );
    expect(done(advanceWorldEvents(state, month(200, 200, 2)).state)).not.toContain('yan-liang');
  });

  it('사람이 맡은 장수의 대사는 지어내지 않지만 NPC 재야는 사람 나라에 올 수 있다', () => {
    const { state, at } = world(
      207,
      [
        ['유비', 1],
        ['조조', 2],
        ['제갈량', null],
      ],
      '유비',
    );
    const { state: next, effects } = advanceWorldEvents(state, month(207, 207, 6));
    expect(done(next)).toContain('three-visits');
    expect(at(next, '제갈량')).toMatchObject({ nationId: 1, officerLevel: 1, cityKey: 1 });
    expect(effects.news.some((text) => text.startsWith('제갈량: “'))).toBe(true);
    expect(effects.news.some((text) => text.startsWith('유비: “'))).toBe(false);
  });

  it('연의에만 나오는 사건은 제목에 적는다', () => {
    const { state } = world(184, [
      ['유비', 1],
      ['관우', 1],
      ['장비', 1],
      ['장각', 2],
    ]);
    const { news } = advanceWorldEvents(state, month(184, 184, 2)).effects;
    expect(news[0]).toMatch(/^【도원결의, 연의】/);
  });

  it('입력 기록을 다시 돌리면 같은 상태가 되고 저장한 상태도 다시 읽힌다', () => {
    const { replay, state } = world(191, [
      ['원소', 1],
      ['한복', 2],
      ['순욱', 2],
    ]);
    const tick = month(191, 191, 6);
    replay.monthlyTick = tick;
    const next = advanceWorldEvents(state, tick).state;
    const replayed = applyRecordedInput(replay, {
      sequence: 1,
      tick,
      generalId: null,
      kind: EVENTS_STEP_KIND,
      status: 'APPLIED',
      payload: { tick },
      result: { tick },
    });
    expect(replayed.state).toEqual(next);
    expect(readWorldEvents(JSON.parse(JSON.stringify(next.events)))).toEqual(next.events);
  });

  it('역사 자료가 없는 옛 월드와 아는 인물이 없는 월드에서는 켜지지 않는다', () => {
    expect(historyConfig(contestInitial(3))).toEqual({});
    const { initial, data } = world(200, [
      ['원소', 1],
      ['안량', 1],
      ['조조', 2],
      ['관우', 2],
    ]);
    const old = { ...(data['world-events-v1'] as Record<string, never>) };
    delete old.history;
    expect(worldEventsConfigSchema.parse(old)).not.toHaveProperty('history');
    const { state } = initialReplayState(initial, { ...data, 'world-events-v1': old });
    expect(state.events).not.toHaveProperty('history');
    expect(advanceWorldEvents(state, month(200, 200, 2)).effects.news).toEqual([]);
  });
});
