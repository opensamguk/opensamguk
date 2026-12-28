import { describe, expect, it } from 'vitest';
import { contestReplay } from '../../test/contestFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import { checkNationBet, decideContestInput } from '../contest/actions';
import { advanceContests, closeContests, settleContests } from '../contest/settle';
import { cloneWorld } from '../model/clone';
import type { WorldState } from '../model/world';
import { standingNations } from './nation';

const M = TICKS_PER_MONTH;
/** 나라마다 도시를 하나씩 가진 월드다. */
function nations(count: number): WorldState {
  const { state } = contestReplay(8);
  const nation = state.nations[1]!;
  const city = Object.values(state.cities).find((row) => row.kind !== 'PASS' && row.kind !== 'FIELD')!;
  for (const row of Object.values(state.cities)) row.nationId = null;
  for (let id = 1; id <= count; id++) {
    const cityKey = 900 + id;
    state.cities[cityKey] = { ...city, cityKey, nationId: id };
    state.nations[id] ??= { ...nation, id, name: `나라${id}`, capitalCityKey: cityKey };
  }
  return state;
}
const lose = (state: WorldState, ...ids: number[]) => {
  const next = cloneWorld(state);
  for (const city of Object.values(next.cities)) if (city.nationId && ids.includes(city.nationId)) city.nationId = null;
  return next;
};
/** 이 달의 정산만 바로 부른다. */
const month = (state: WorldState, tick: number) => {
  const next = cloneWorld(state);
  next.contest!.monthlyTick = tick - M;
  next.contest!.tournament.open = null;
  next.contest!.auction.open = [];
  return settleContests(next, tick);
};
const bet = (
  state: WorldState,
  actor: number,
  selection: number[],
  amount: number,
  bettingId = 1,
  tick = 12 * M + 1,
) => {
  const outcome = decideContestInput(state, actor, 'betting.place', { bettingId, selection, amount }, tick);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome;
};

describe('INT-32 국가 베팅', () => {
  it('한 해 뒤 1월에 최후 4국과 천통국 내기를 한 번씩만 연다', () => {
    const state = nations(6);
    expect(standingNations(state)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(month(state, 11 * M).state.contest!.nationBetting.open).toEqual([]);
    const opened = month(state, 12 * M);
    const { open } = opened.state.contest!.nationBetting;
    expect(open.map((row) => [row.id, row.name, row.selectCount, row.bonus, row.closesTick])).toEqual([
      [1, '최후 4국 예상', 4, 5000, 36 * M],
      [2, '천통국 예상', 1, 2000, 36 * M],
    ]);
    const power = open[0]!.candidates.map((row) => row.power);
    expect(power).toEqual([...power].sort((a, b) => b - a));
    expect(opened.effects.news.filter((row) => row.kind === 'betting').map((row) => row.text)).toEqual([
      '【내기】 중원의 강자를 점치는 내기가 열렸습니다! 호사가들을 기다립니다!',
      '【내기】 천하통일 후보를 점치는 내기가 열렸습니다! 호사가들을 기다립니다!',
    ]);
    // 사람 장수에게만 알린다.
    expect(new Set(opened.effects.logs.map((row) => row.generalId))).toEqual(new Set([1, 2, 3]));
    expect(month(opened.state, 13 * M).state.contest!.nationBetting.open).toHaveLength(2);
    // 셋째 해부터 나라가 여덟 이하면 천통국 내기를 한 번 더 연다.
    const third = month(opened.state, 36 * M).state.contest!.nationBetting.open;
    expect(third.map((row) => [row.name, row.bonus])).toEqual([
      ['최후 4국 예상', 5000],
      ['천통국 예상', 2000],
      ['천통국 예상', 1000],
    ]);
  });

  it('남은 나라가 고를 수보다 많지 않으면 열지 않는다', () => {
    const opened = month(nations(4), 12 * M).state.contest!.nationBetting;
    expect(opened.open.map((row) => row.selectCount)).toEqual([1]);
    expect(opened.done).toEqual([0, 1]);
  });

  it('10에서 1,000까지 10점 단위로 걸고 같은 선택은 합치며 한도는 사람마다 센다', () => {
    let state = month(nations(6), 12 * M).state;
    const at = 12 * M + 1;
    const check = (input: { selection?: number[]; amount?: number; bettingId?: number }, points?: number, tick = at) =>
      checkNationBet(state, 1, tick, { bettingId: 1, ...input }, points);
    expect(check({ selection: [0, 1, 2] })).toMatchObject({ message: '고른 후보의 수가 맞지 않습니다.' });
    expect(check({ selection: [0, 1, 2, 2] })).toMatchObject({ message: '같은 후보를 두 번 골랐습니다.' });
    expect(check({ selection: [0, 1, 2, 6] })).toMatchObject({ message: '후보에 없는 선택입니다.' });
    expect(check({ amount: 5 })).toMatchObject({ code: 'BAD_AMOUNT' });
    expect(check({ amount: 15 })).toMatchObject({ code: 'BAD_AMOUNT' });
    expect(check({ bettingId: 9 })).toMatchObject({ message: '없는 베팅입니다' });
    expect(check({ amount: 100 }, 90)).toMatchObject({ message: '유산 포인트가 충분하지 않습니다.' });
    expect(check({}, 100, 36 * M)).toMatchObject({ message: '이미 마감된 베팅입니다' });
    const first = bet(state, 1, [3, 1, 0, 2], 600);
    expect(first.effects.heritage).toMatchObject([{ userId: 'user-1', kind: 'BET_STAKE', delta: -600 }]);
    state = bet(first.state, 1, [0, 1, 2, 3], 300).state;
    expect(state.contest!.nationBetting.open[0]!.bets).toEqual([
      { generalId: 1, userId: 'user-1', selection: [0, 1, 2, 3], amount: 900 },
    ]);
    expect(check({ amount: 200 })).toMatchObject({ message: '유산 포인트는 100까지만 걸 수 있습니다.' });
    expect(checkNationBet(state, 2, at, { bettingId: 1, amount: 1000 })).toEqual({ ok: true });
  });

  it('나라가 고를 수만큼 남으면 다음 걸음에서 정산하고 포인트를 보낸다', () => {
    let state = month(nations(6), 12 * M).state;
    const { candidates } = state.contest!.nationBetting.open[0]!;
    const index = (id: number) => candidates.findIndex((row) => row.id === id);
    const all = [1, 2, 3, 4].map(index).sort((a, b) => a - b);
    const two = [1, 2, 5, 6].map(index).sort((a, b) => a - b);
    state = bet(state, 1, all, 100).state;
    state = bet(state, 2, two, 100).state;
    const before = advanceContests(lose(state, 6), 12 * M + 2);
    expect(before.effects.records).toEqual([]);
    const { state: after, effects } = advanceContests(lose(state, 5, 6), 12 * M + 2);
    expect(after.contest!.nationBetting.open.map((row) => row.id)).toEqual([2]);
    // 총액 5,200을 2,600, 1,300, 650, 325로 나누고 빈 단계는 아래로, 남은 것은 맨 위로 간다.
    expect(effects.heritage.map((row) => [row.userId, row.kind, row.delta])).toEqual([
      ['user-1', 'BET_PAYOUT', 3250],
      ['user-2', 'BET_PAYOUT', 1950],
    ]);
    expect(effects.heritage.map((row) => row.text)).toEqual([
      '최후 4국 예상 베팅 당첨 보상으로 3,250 포인트를 받음.',
      '최후 4국 예상 베팅 부분 당첨(2/4) 보상으로 1,950 포인트를 받음.',
    ]);
    expect(effects.records).toMatchObject([
      { kind: 'betting', number: 1, outcome: 'settled', total: 5200, paid: 5200, winners: all },
    ]);
    expect(effects.news).toMatchObject([
      { text: '【내기】 192년 1월에 열렸던 최후 4국 예상 내기의 결과가 나왔습니다!' },
    ]);
  });

  it('한꺼번에 여럿이 망해 수를 건너뛰면 돌려준다', () => {
    const state = bet(month(nations(6), 12 * M).state, 1, [0, 1, 2, 3], 100).state;
    const { effects } = advanceContests(lose(state, 4, 5, 6), 12 * M + 2);
    expect(effects.heritage.map((row) => [row.kind, row.delta])).toEqual([['BET_REFUND', 100]]);
    expect(effects.records).toMatchObject([{ outcome: 'refunded', winners: [] }]);
  });

  it('통일로 끝나면 천통국 내기를 정산하고 그 밖의 끝에서는 돌려준다', () => {
    let state = month(nations(6), 12 * M).state;
    const { candidates } = state.contest!.nationBetting.open[1]!;
    state = bet(state, 1, [candidates.findIndex((row) => row.id === 1)], 100, 2).state;
    const united = closeContests(lose(state, 2, 3, 4, 5, 6), 13 * M)!;
    expect(united.effects.heritage.map((row) => [row.kind, row.delta])).toEqual([['BET_PAYOUT', 2100]]);
    const ended = closeContests(state, 13 * M)!;
    expect(ended.effects.heritage.map((row) => [row.kind, row.delta])).toEqual([['BET_REFUND', 100]]);
    expect(ended.state.contest!.closed).toBe(true);
    expect(closeContests(ended.state, 13 * M)).toBeNull();
  });
});
