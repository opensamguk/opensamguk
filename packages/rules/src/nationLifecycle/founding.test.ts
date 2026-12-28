import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { initialBasicLedger } from '../basicCommands/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { applyEffects } from '../commands/effects';
import type { WorldState } from '../model/world';
import { resolverForRuleFeatures } from '../ruleCommands';
import { isUprising } from './founding';
import { settleNationLifecycleMonthly } from './monthly';
import { assertNationLifecycle, isWandering } from './state';

const month = (count: number) => count * TICKS_PER_MONTH;
const args = { name: '새 나라', color: '#123456', philosophy: '유가' };
function world() {
  const state = commandWorld();
  state.nationStrategy = { version: 1, nations: {}, basic: initialBasicLedger() };
  state.cities[3]!.level = 5;
  Object.assign(state.generals[3]!, { nationId: null, officerLevel: 0 });
  return state;
}
const run = (state: WorldState, generalId: number, key: string, value: unknown, tick: number) =>
  resolverForRuleFeatures(state)!.run(
    state,
    { generalId, tick, unitSet: testUnits, target: 'general' },
    key,
    value,
    rngFor('founding', key),
  );
function next(state: WorldState, generalId: number, key: string, value: unknown, tick: number) {
  const result = run(state, generalId, key, value, tick);
  if ('code' in result) throw new Error(result.message);
  const after = applyEffects(state, result.effects);
  assertNationLifecycle(after);
  return { state: after, result };
}
const raised = () => next(world(), 4, 'uprising', {}, 0).state;
const gathered = () => next(raised(), 3, 'join', { nationId: 3 }, 1).state;

describe('AC-INT-32-6 거병', () => {
  it('재야가 병력과 금 없이 자기 이름의 방랑군을 일으킨다', () => {
    const before = world();
    before.campaign!.units = before.campaign!.units.filter((unit) => unit.ownerId !== 4);
    Object.assign(before.generals[4]!, { gold: 0, name: '조조' });
    const { state, result } = next(before, 4, 'uprising', {}, 100);
    expect(state.nations[3]).toMatchObject({
      name: '조조',
      color: '#330000',
      level: 0,
      gold: 0,
      rice: 2000,
      capitalCityKey: null,
      isNpc: true,
      financeRates: { taxPercent: 20, salaryPercent: 100 },
    });
    expect(state.generals[4]).toMatchObject({ nationId: 3, officerLevel: 12, experience: 100, dedication: 100 });
    expect(state.cities[3]!.nationId).toBeNull();
    expect(state.nationLifecycle!.nations).toEqual({ '3': { sinceTick: 100, uprising: true } });
    expect(state.nationStrategy!.nations['3']).toEqual({ strategicUntil: 12, commands: {} });
    expect(state.nationStrategy!.basic!.nations['3']).toEqual({ diplomacyFrom: 72 });
    expect(result.history).toMatchObject([{ nationId: 3, text: '조조가 도시3에서 거병' }]);
  });
  it('같은 이름의 나라가 있으면 군과 번호를 붙인다', () => {
    const state = world();
    state.nations[1]!.name = '장수4';
    state.nations[2]!.name = '장수4군';
    expect(next(state, 4, 'uprising', {}, 0).state.nations[3]!.name).toBe('장수4군2');
  });
  it('소속 장수와 시작 3년 뒤의 재야를 거절한다', () => {
    expect(run(world(), 1, 'uprising', {}, 0)).toMatchObject({ code: 'BAD_STATE' });
    expect(run(world(), 4, 'uprising', {}, month(36) - 1)).toHaveProperty('effects');
    expect(run(world(), 4, 'uprising', {}, month(36))).toMatchObject({ code: 'PROTECTED' });
  });
});

describe('AC-INT-32-6 방랑군의 사람 모으기와 건국', () => {
  it('임관한 장수는 방랑군 군주가 있는 도시로 간다', () => {
    const state = gathered();
    expect(state.generals[3]).toMatchObject({ nationId: 3, officerLevel: 1, cityKey: 3 });
    expect(isWandering(state, 3) && isUprising(state, 3)).toBe(true);
    const random = world();
    for (const id of [1, 2]) random.nations[id]!.restrictions = { recruitmentBlocked: true } as never;
    const band = next(random, 4, 'uprising', {}, 0).state;
    expect(next(band, 3, 'join_random', {}, 1).state.generals[3]).toMatchObject({ nationId: 3, cityKey: 3 });
  });
  it('군주가 없는 방랑군에는 스스로도 무작위로도 임관하지 못한다', () => {
    const state = raised();
    state.generals[4]!.officerLevel = 1;
    expect(run(state, 3, 'join', { nationId: 3 }, 1)).toMatchObject({ code: 'BAD_TARGET' });
    for (const id of [1, 2]) state.nations[id]!.restrictions = { recruitmentBlocked: true } as never;
    expect(run(state, 3, 'join_random', {}, 1)).toMatchObject({ code: 'BAD_TARGET' });
  });
  it('두 명이 모이면 빈 소도시에 이름, 색, 성향을 정해 건국한다', () => {
    const before = gathered();
    const { state, result } = next(before, 4, 'found', args, month(1));
    expect(state.nations[3]).toMatchObject({ ...args, level: 1, capitalCityKey: 3, rice: 2000 });
    expect(state.cities[3]).toMatchObject({ nationId: 3, supplied: true });
    expect(state.nationLifecycle!.nations).toEqual({});
    expect(state.nationStrategy!.basic!.nations['3']).toEqual({ diplomacyFrom: 72, founded: true });
    expect(state.generals[4]!.experience).toBe(before.generals[4]!.experience + 1000);
    expect(state.generals[4]!.dedication).toBe(before.generals[4]!.dedication + 1000);
    expect(result.logs[0]!.text).toBe('새 나라를 건국했습니다.');
    // 건국한 뒤에는 다시 건국할 수 없다.
    expect(run(state, 4, 'found', { ...args, name: '다른 나라' }, month(2))).toMatchObject({ code: 'BAD_STATE' });
  });
  it.each<[string, string, number, number, unknown, (s: WorldState) => void]>([
    ['혼자인 방랑군', 'BAD_STATE', 4, month(1), args, (s: WorldState) => void (s.generals[3]!.nationId = null)],
    ['군주가 아닌 장수', 'NOT_RULER', 3, month(1), args, () => {}],
    ['첫 달', 'PROTECTED', 4, month(1) - 1, args, () => {}],
    ['시작 3년 뒤', 'PROTECTED', 4, month(36), args, () => {}],
    ['큰 도시', 'BAD_TARGET', 4, month(1), args, (s: WorldState) => void (s.cities[3]!.level = 7)],
    ['남의 도시', 'BAD_TARGET', 4, month(1), args, (s: WorldState) => void (s.cities[3]!.nationId = 1)],
    ['같은 국호', 'BAD_STATE', 4, month(1), { ...args, name: '국가1' }, () => {}],
    ['긴 국호', 'BAD_ARGS', 4, month(1), { ...args, name: '가나다라마바사아자차' }, () => {}],
  ])('%s은 건국하지 못한다', (_name, code, generalId, tick, value, change) => {
    const state = gathered();
    change(state);
    expect(run(state, generalId, 'found', value, tick)).toMatchObject({ code });
  });
  it('재야는 거병 없이 건국할 수 없고 방랑군은 재정착으로 건국을 건너뛸 수 없다', () => {
    expect(run(world(), 4, 'found', args, month(1))).toMatchObject({ code: 'BAD_STATE' });
    expect(run(gathered(), 4, 'resettle', {}, month(1))).toMatchObject({ code: 'BAD_STATE' });
  });
  it('24개월 안에 건국하지 못한 방랑군은 흩어진다', () => {
    const state = gathered();
    expect(settleNationLifecycleMonthly(state, month(24) - 1).state.nations[3]).toBeDefined();
    const ended = settleNationLifecycleMonthly(state, month(24)).state;
    expect(ended.nations[3]).toBeUndefined();
    expect([ended.generals[3]!.nationId, ended.generals[4]!.nationId]).toEqual([null, null]);
  });
});
