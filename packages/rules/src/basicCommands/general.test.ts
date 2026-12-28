import { describe, expect, it } from 'vitest';
import { createRng, type Rng } from '@opensamguk/shared';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { tacticalFixture } from '../../test/tacticalFixture';
import { readCampaignState } from '../campaign/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { forcedMarchPath } from '../commandPaths';
import { applyEffects } from '../commands/effects';
import { runGeneralTurn } from '../commands/turn';
import type { CommandResult } from '../commands/types';
import { assertLineageFinal } from '../lineage/invariants';
import type { WorldState } from '../model/world';
import { resolverForRuleFeatures } from '../ruleCommands';
import { basicGeneralCommands, giftAmount, procureScore, TRAVEL_SCENES } from './general';
import { generalTrait } from './growth';

/** 정한 값을 차례로 내는 난수. 다 쓰면 마지막 값을 되풀이한다. */
const fixed = (...values: number[]): Rng => {
  let index = 0;
  const next = () => values[Math.min(index++, values.length - 1)]!;
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (rows) => rows[Math.floor(next() * rows.length)]!,
  };
};
function run(state: WorldState, id: number, key: string, args: unknown = {}, tick = 0, rng = createRng('basic')) {
  return resolverForRuleFeatures(state)!.run(state, { generalId: id, tick, unitSet: testUnits }, key, args, rng);
}
function ok(state: WorldState, id: number, key: string, args: unknown = {}, tick = 0, rng = createRng('basic')) {
  const result = run(state, id, key, args, tick, rng);
  if ('code' in result) throw new Error(`${result.code}: ${result.message}`);
  const next = applyEffects(state, result.effects);
  readCampaignState(next.campaign, next);
  return { next, result, text: result.logs.map((log) => log.text).join('\n') };
}
const code = (result: CommandResult | { code: string }) => ('code' in result ? result.code : null);

describe('AC-INT-31-4 장수 명령 10개', () => {
  it('원장이 없는 기존 월드에서는 모두 꺼져 있다', () => {
    const state = commandWorld();
    delete state.nationStrategy!.basic;
    const args: Record<string, unknown> = {
      forced_march: { cityKey: 3 },
      gift: { generalId: 2, resource: 'gold', amount: 1 },
      join_general: { generalId: 1 },
    };
    for (const command of basicGeneralCommands)
      expect(code(run(state, 1, command.key, args[command.key] ?? {})), command.key).toBe('COMMAND_DISABLED');
  });

  it('강행은 3칸 안의 도시로 가고 함께 가는 부곡의 훈련과 사기를 낮춘다', () => {
    const state = commandWorld();
    state.cities[2]!.nationId = 1;
    state.generals[2]!.cityKey = 1;
    state.campaign!.units = state.campaign!.units.filter((unit) => unit.id === 1);
    state.campaign!.units[0]!.atmos = 22;
    const { next, text } = ok(state, 1, 'forced_march', { cityKey: 4 });
    expect(next.generals[1]).toMatchObject({ cityKey: 4, gold: 99_900, experience: 100 });
    expect(next.campaign!.units[0]).toMatchObject({ train: 95, atmos: 20 });
    expect(text).toBe('도시4 방면으로 강행했습니다.');
    expect(next.generals[1]!.statExperience!.leadership).toBe(1);
    state.campaign!.units[0]!.atmos = 5;
    expect(ok(state, 1, 'forced_march', { cityKey: 4 }).next.campaign!.units[0]!.atmos).toBe(20);
  });
  it('강행은 4칸 떨어진 도시를 거절한다', () => {
    const state = commandWorld();
    state.cities[2]!.nationId = null;
    state.cities[5] = { ...structuredClone(state.cities[4]!), cityKey: 5, name: '도시5', connections: [4] };
    state.cities[4]!.connections.push(5);
    expect(forcedMarchPath(state, 1, 4, 0)).toEqual([1, 2, 3, 4]);
    expect(code(run(state, 1, 'forced_march', { cityKey: 5 }))).toBe('NOT_ADJACENT');
  });
  it('방랑 군주가 강행하면 소속 장수가 모두 함께 간다', () => {
    const state = commandWorld();
    for (const city of Object.values(state.cities)) city.nationId = null;
    state.nations[2]!.capitalCityKey = null;
    state.nations[1]!.capitalCityKey = null;
    state.nationLifecycle!.nations = { 1: { sinceTick: 0 }, 2: { sinceTick: 0 } };
    state.campaign!.units = [];
    const { next, result } = ok(state, 2, 'forced_march', { cityKey: 4 });
    expect([2, 3].map((id) => next.generals[id]!.cityKey)).toEqual([4, 4]);
    expect(next.generals[1]!.cityKey).toBe(1);
    expect(result.reports).toMatchObject([{ generalId: 3, text: '방랑군이 도시4 방면으로 강행했습니다.' }]);
  });
  it('강행은 적 도시를 지나거나 금이 모자라거나 같은 도시면 거절한다', () => {
    const state = commandWorld();
    expect(code(run(state, 1, 'forced_march', { cityKey: 3 }))).toBe('NOT_ADJACENT');
    expect(code(run(state, 1, 'forced_march', { cityKey: 1 }))).toBe('BAD_TARGET');
    expect(code(run(state, 1, 'forced_march', { cityKey: 99 }))).toBe('BAD_TARGET');
    state.cities[2]!.nationId = null;
    state.generals[1]!.gold = 99;
    expect(code(run(state, 1, 'forced_march', { cityKey: 3 }))).toBe('NO_GOLD');
  });

  it('물자조달은 국고를 늘리고 점수의 몫만큼 경험과 공헌을 준다', () => {
    const state = commandWorld();
    Object.assign(state.generals[1]!, { injury: 0 });
    // 금, 배율 1.0, 보통 결과, 통솔 경험
    const { next, text } = ok(state, 1, 'procure', {}, 0, fixed(0, 0.5, 0.9, 0));
    // 100 + 80 + 70 + 18 + 20 = 288. 전선의 수도지만 시작 해라 깎이지 않는다.
    expect(next.nations[1]!.gold).toBe(100_288);
    expect(next.generals[1]).toMatchObject({ experience: 67, dedication: 96 });
    expect(text).toBe('금을 288 조달했습니다.');
    const good = ok(state, 1, 'procure', {}, 0, fixed(0.9, 0.5, 0.35, 0.5, 0));
    expect(good.next.nations[1]!.rice).toBe(100_000 + Math.round(288 * 2.6));
    expect(good.text).toMatch(/^조달을 성공하여 쌀을/);
    expect(ok(state, 1, 'procure', {}, 0, fixed(0.9, 0.5, 0.2, 0.5, 0)).text).toMatch(/^조달을 실패하여 쌀을/);
  });
  it('물자조달은 경험을 더한 뒤 반올림하고 부상과 경험 등급을 점수에 넣는다', () => {
    const state = commandWorld();
    Object.assign(state.generals[1]!, { leadership: 12, strength: 10, intel: 10, injury: 0, experience: 4554 });
    state.campaign!.units = [];
    // 12 + 13 + 13 = 38, 경험 등급 21, 배율 1.136이면 45다. 4554 + 45 * 0.7 / 3은 4564.5라 4565가 된다.
    const { next } = ok(state, 1, 'procure', {}, 0, fixed(0, 0.84, 0.9, 0));
    expect(next.nations[1]!.gold).toBe(100_045);
    expect(next.generals[1]!.experience).toBe(4565);
    Object.assign(state.generals[1]!, { leadership: 100, strength: 80, intel: 70, injury: 50, experience: 0 });
    expect(procureScore(state, 1)).toBe(50 + (40 + 9) + (35 + 10));
  });
  it('물자조달은 교전국이나 곧 싸울 상대와 맞닿은 도시에서 절반만 거둔다', () => {
    const state = commandWorld();
    state.generals[1]!.injury = 0;
    const gained = () => ok(state, 1, 'procure', {}, 0, fixed(0, 0.5, 0.9, 0)).next.nations[1]!.gold - 100_000;
    expect(gained()).toBe(288);
    state.nations[1]!.capitalCityKey = 4;
    expect(gained()).toBe(144);
    Object.assign(state.diplomacies[0]!, { state: 'DECLARED', untilTick: 5 * TICKS_PER_MONTH });
    expect(gained()).toBe(144);
    state.diplomacies[0]!.untilTick = 6 * TICKS_PER_MONTH;
    expect(gained()).toBe(288);
    state.diplomacies = [];
    expect(gained()).toBe(288);
  });
  it('물자조달은 재야, 남의 도시, 끊긴 보급을 거절한다', () => {
    const state = commandWorld();
    expect(code(run(state, 4, 'procure'))).toBe('NOT_NATION');
    state.cities[1]!.supplied = false;
    expect(code(run(state, 1, 'procure'))).toBe('NO_SUPPLY');
    state.generals[1]!.cityKey = 2;
    expect(code(run(state, 1, 'procure'))).toBe('NOT_OWN_CITY');
  });

  it('인재탐색은 못 찾으면 비용과 작은 경험만, 찾으면 재야 장수를 만든다', () => {
    const state = commandWorld();
    // 턴 명령이 만든 장수가 하나도 없으면 반드시 찾는다.
    expect(Object.keys(ok(state, 1, 'scout_talent', {}, 0, fixed(0.999)).next.generals)).toHaveLength(5);
    state.nationStrategy!.basic!.generals[4] = { origin: 'scout' };
    const miss = ok(state, 1, 'scout_talent', {}, 0, fixed(0.999));
    expect(Object.keys(miss.next.generals)).toHaveLength(4);
    expect(miss.next.generals[1]).toMatchObject({ gold: 99_980, experience: 100, dedication: 70 });
    expect(miss.text).toBe('인재를 찾지 못했습니다.');
    let index = 0;
    const seeded = createRng('talent');
    const rng: Rng = { ...seeded, next: () => (index++ === 0 ? 0 : seeded.next()) };
    const hit = ok(state, 1, 'scout_talent', {}, 100, rng);
    const added = hit.next.generals[5]!;
    expect(added).toMatchObject({ id: 5, userId: null, nationId: null, officerLevel: 0, special: null, crew: 0 });
    expect(added.leadership + added.strength + added.intel).toBe(150);
    expect(added.politics! + added.charm!).toBe(100);
    expect(added.nextTurnTick).toBeGreaterThan(100);
    expect(added.age).toBeGreaterThanOrEqual(20);
    expect(added.birthYear).toBe(191 - added.age);
    expect(hit.next.campaign!.sources['5']).toBe('command:100#general:5');
    expect(hit.next.generals[1]).toMatchObject({ experience: 200, dedication: 300 });
    expect(hit.text).toContain(added.name);
    expect(() => assertLineageFinal(hit.next, 100)).not.toThrow();
    const { age } = added;
    expect(hit.next.nationStrategy!.basic!.generals[5]).toMatchObject({
      origin: 'scout',
      domestic: { nextAge: Math.round((80 - age) / 12) + age },
      war: { nextAge: Math.round((80 - age) / 6) + age },
    });
    const gained = hit.next.generals[1]!.statExperience!;
    expect(gained.leadership + gained.strength + gained.intel).toBe(3);
  });
  it('인재탐색은 평균 숙련을 유형에 맞게 나누고 소수를 버린다', () => {
    const state = commandWorld();
    state.generals[1]!.proficiency = { 1: 290, 5: 3 };
    // 의병은 평균에서 뺀다. 290 / 3을 여덟으로 나눠 다섯 몫과 한 몫씩 준다.
    state.nationStrategy!.basic!.generals[4] = { origin: 'volunteer' };
    state.generals[4]!.proficiency = { 1: 9000 };
    const shares = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      const { next } = ok(state, 1, 'scout_talent', {}, 0, createRng(`dex-${seed}`));
      const row = next.generals[5];
      if (!row) continue;
      expect(row.proficiency![5]).toBe(1);
      shares.add([1, 2, 3, 4].map((arm) => row.proficiency![arm]).join());
    }
    expect([...shares].sort()).toEqual(['12,12,12,60', '12,12,60,12', '12,60,12,12', '24,24,24,24', '60,12,12,12']);
  });
  it('인재탐색은 금이나 판의 자리가 없으면 거절한다', () => {
    const state = commandWorld();
    state.generals[1]!.gold = 19;
    expect(code(run(state, 1, 'scout_talent'))).toBe('NO_GOLD');
    state.generals[1]!.gold = 20;
    state.lineage!.config.limits.maxGenerals = 4;
    expect(code(run(state, 1, 'scout_talent'))).toBe('AT_MAX');
  });

  it('증여는 쌀 500을 남기고 옮기며 받은 장수에게 알린다', () => {
    const state = commandWorld();
    state.generals[2]!.rice = 800;
    const { next, result, text } = ok(state, 2, 'gift', { generalId: 3, resource: 'rice', amount: 1000 });
    expect(next.generals[2]).toMatchObject({ rice: 500, experience: 70, dedication: 100 });
    expect(next.generals[3]!.rice).toBe(100_300);
    expect(text).toBe('장수3에게 쌀 300을 증여했습니다.');
    expect(result.reports).toMatchObject([{ generalId: 3, text: '장수2에게서 쌀 300을 증여 받았습니다.' }]);
  });
  it('증여는 100 단위로 맞춘 양을 옮기고 가진 만큼만 준다', () => {
    const state = commandWorld();
    state.generals[2]!.gold = 1300;
    state.generals[3]!.gold = 200;
    const args = { generalId: 3, resource: 'gold', amount: 500 };
    const { next } = ok(state, 2, 'gift', args);
    expect([next.generals[2]!.gold, next.generals[3]!.gold]).toEqual([800, 700]);
    expect([1, 149, 150, 99_999].map(giftAmount)).toEqual([100, 100, 200, 10_000]);
    // 금은 없어도, 쌀은 딱 500이어도 실행되고 옮기는 양만 0이다.
    Object.assign(state.generals[2]!, { gold: 0, rice: 500 });
    for (const resource of ['gold', 'rice'] as const) {
      const empty = ok(state, 2, 'gift', { ...args, resource });
      expect(empty.next.generals[2]).toMatchObject({ gold: 0, rice: 500, experience: 70, dedication: 100 });
    }
  });
  it('증여는 자신, 다른 국가, 없는 자원을 거절한다', () => {
    const state = commandWorld(),
      args = { resource: 'gold', amount: 10 };
    expect(code(run(state, 2, 'gift', { ...args, generalId: 2 }))).toBe('BAD_TARGET');
    expect(code(run(state, 2, 'gift', { ...args, generalId: 1 }))).toBe('BAD_TARGET');
    expect(code(run(state, 2, 'gift', { ...args, generalId: 3, amount: 0 }))).toBe('BAD_ARGS');
    state.generals[2]!.rice = 499;
    expect(code(run(state, 2, 'gift', { ...args, generalId: 3, resource: 'rice' }))).toBe('NO_RICE');
  });

  it('장수 따라 임관은 대상 장수의 도시로 가서 그 국가에 든다', () => {
    const state = commandWorld();
    state.cities[3]!.nationId = 2;
    state.generals[4]!.cityKey = 1;
    state.generals[3]!.cityKey = 3;
    const { next, text } = ok(state, 4, 'join_general', { generalId: 3 });
    expect(next.generals[4]).toMatchObject({ nationId: 2, officerLevel: 1, cityKey: 3, experience: 700 });
    expect(text).toBe('국가2에 임관했습니다.');
    // 대상이 남의 땅에 나가 있어도 그 도시로 간다.
    state.generals[3]!.cityKey = 1;
    expect(ok(state, 4, 'join_general', { generalId: 3 }).next.generals[4]!.cityKey).toBe(1);
  });
  it('시작 3년 안에는 사람이 맡은 장수 10명이 찬 국가에 임관할 수 없고, NPC만 많은 국가에는 들어갈 수 있다', () => {
    const state = commandWorld();
    for (const id of [2, 3, 4]) state.generals[id]!.userId = `user-${id}`;
    for (let id = 5; id <= 12; id++)
      state.generals[id] = { ...state.generals[3]!, id, name: `장수${id}`, userId: `user-${id}` };
    for (let id = 5; id <= 12; id++) state.campaign!.sources[id] = `test:${id}`;
    const early = 36 * TICKS_PER_MONTH - 1;
    expect(run(state, 4, 'join_general', { generalId: 3 }, early)).toMatchObject({
      code: 'PROTECTED',
      message: '초반 3년에는 사람이 맡은 장수가 10명 이상인 국가에 임관할 수 없습니다.',
    });
    expect(code(run(state, 4, 'join', { nationId: 2 }, early))).toBe('PROTECTED');
    // 한 자리라도 NPC면 사람은 들어가고, 스스로 임관하는 NPC는 원작대로 모두 세어 막힌다.
    state.generals[12]!.userId = null;
    expect(code(run(state, 4, 'join_general', { generalId: 3 }, early))).toBeNull();
    expect(code(run(state, 4, 'join', { nationId: 2 }, early))).toBeNull();
    state.generals[4]!.userId = null;
    expect(run(state, 4, 'join_general', { generalId: 3 }, early)).toMatchObject({
      code: 'PROTECTED',
      message: '초반 3년에는 장수가 10명 이상인 국가에 임관할 수 없습니다.',
    });
    expect(ok(state, 4, 'join_general', { generalId: 3 }, early + 1).next.generals[4]!.experience).toBe(100);
    delete state.generals[12];
    delete state.campaign!.sources[12];
    expect(ok(state, 4, 'join_general', { generalId: 3 }, early).next.generals[4]!.experience).toBe(700);
  });
  it('하야한 장수는 12턴 동안 임관도 거병도 못 한다', () => {
    const { next } = ok(commandWorld(), 3, 'resign');
    const month = (count: number) => count * TICKS_PER_MONTH;
    const wait = { code: 'BAD_STATE', message: '재야가 된 지 12턴이 지나야 합니다.' };
    next.generals[3]!.cityKey = 3;
    expect(run(next, 3, 'join_general', { generalId: 1 }, month(11))).toMatchObject(wait);
    expect(run(next, 3, 'join', { nationId: 1 }, month(11))).toMatchObject(wait);
    expect(run(next, 3, 'join_random', {}, month(11))).toMatchObject(wait);
    expect(run(next, 3, 'uprising', {}, month(11))).toMatchObject(wait);
    expect(code(run(next, 3, 'join_general', { generalId: 1 }, month(12)))).toBeNull();
    const old = commandWorld();
    delete old.nationStrategy!.basic;
    expect(code(run(ok(old, 3, 'resign').next, 3, 'join', { nationId: 1 }))).toBeNull();
  });
  it('장수 따라 임관은 소속 장수, 재야 대상, 임관 금지국을 거절한다', () => {
    const state = commandWorld();
    expect(code(run(state, 3, 'join_general', { generalId: 1 }))).toBe('BAD_STATE');
    expect(code(run(state, 4, 'join_general', { generalId: 4 }))).toBe('BAD_TARGET');
    expect(code(run(state, 4, 'join_general', { generalId: 77 }))).toBe('BAD_TARGET');
    state.commandMeta = {
      nextNationId: 3,
      offers: {},
      lastNationRecruitmentLock: { blockedNationId: 2 },
    } as unknown as NonNullable<WorldState['commandMeta']>;
    expect(code(run(state, 4, 'join_general', { generalId: 3 }))).toBe('PROTECTED');
  });

  it('은퇴는 두 달에 걸쳐 나이와 능력치를 물려주고 통솔을 넘치는 병력만 돌려보낸다', () => {
    const state = commandWorld();
    Object.assign(state.generals[1]!, { birthYear: 121, deathYear: 200, experience: 101, dedication: 50 });
    Object.assign(state.generals[1]!, {
      statExperience: { leadership: 7, strength: 0, intel: 0 },
      proficiency: { 1: 101 },
    });
    const first = ok(state, 1, 'retire', {}, 100);
    expect(first.text).toBe('은퇴 수행 중... (1/2)');
    expect(first.next.generals[1]!.leadership).toBe(100);
    const { next, text } = ok(first.next, 1, 'retire', {}, 100 + TICKS_PER_MONTH);
    expect(text).toBe('나이가 들어 은퇴하고 자손에게 자리를 물려줍니다.');
    expect(next.generals[1]).toMatchObject({
      leadership: 85,
      strength: 68,
      intel: 60,
      politics: 60,
      charm: 60,
      age: 20,
      birthYear: 171,
      deathYear: 250,
      injury: 0,
      experience: 51,
      dedication: 25,
    });
    // 부곡은 통솔 상한을 넘겨 저장할 수 없다.
    expect(next.campaign!.units.find((unit) => unit.id === 1)!.troops).toBe(8500);
    expect(next.cities[1]!.population).toBe(21_500);
    const entry = next.nationStrategy!.basic!.generals[1]!;
    expect(next.generals[1]).toMatchObject({ statExperience: { leadership: 7 }, proficiency: { 1: 51 } });
    // 특기가 없으면 다음 1월에 바로 얻는다.
    expect([entry.domestic!.nextAge, entry.war!.nextAge]).toEqual([0, 0]);
    expect(entry.prepare).toBeUndefined();
  });
  it('두 턴 명령의 준비는 실패한 턴 뒤에도 남고 다른 명령이 성공하면 사라진다', () => {
    const state = commandWorld();
    state.generals[4]!.birthYear = 121;
    const turn = (world: WorldState, commandKey: string, args: unknown = {}) =>
      runGeneralTurn(
        world,
        { generalId: 4, tick: 0, unitSet: testUnits },
        { commandKey, args, explicit: true },
        'prepare',
        {},
        resolverForRuleFeatures(world),
      ).state;
    const prepared = turn(state, 'retire');
    expect(prepared.nationStrategy!.basic!.generals[4]!.prepare).toEqual({ commandKey: 'retire' });
    const failed = turn(prepared, 'procure');
    expect(turn(failed, 'retire').generals[4]!.birthYear).toBe(171);
    const other = turn(prepared, 'travel');
    expect(other.nationStrategy!.basic!.generals[4]!.prepare).toBeUndefined();
    expect(turn(other, 'retire').generals[4]!.birthYear).toBe(121);
  });
  it('은퇴는 60세가 되지 않으면 거절한다', () => {
    expect(run(commandWorld(), 1, 'retire')).toMatchObject({
      code: 'BAD_STATE',
      message: '나이가 60세 이상이어야 합니다.',
    });
  });

  it.each([
    ['reset_domestic_trait', 'domestic', '경작', '내정'],
    ['reset_war_trait', 'war', '무쌍', '전투'],
  ] as const)(
    '%s는 두 달에 걸쳐 그 특기만 비우고 준비한 턴을 뺀 59개월 동안 다시 못 쓴다',
    (key, kind, name, label) => {
      const state = commandWorld();
      expect(run(state, 1, key)).toMatchObject({ code: 'BAD_STATE', message: `${label} 특기가 없습니다.` });
      state.generals[1]!.special = name;
      expect(generalTrait(state.generals[1]!, kind)).toBe(name);
      expect(generalTrait(state.generals[1]!, kind === 'war' ? 'domestic' : 'war')).toBeNull();
      const first = ok(state, 1, key);
      expect(first.next.generals[1]!.special).toBe(name);
      const { next, text } = ok(first.next, 1, key, {}, TICKS_PER_MONTH);
      expect(text).toBe(`새로운 ${label} 특기를 얻을 준비가 되었습니다.`);
      expect(generalTrait(next.generals[1]!, kind)).toBeNull();
      expect(next.nationStrategy!.basic!.generals[1]![kind]).toEqual({
        used: [name],
        nextAge: 32,
        resetFrom: 60,
      });
      Object.assign(next.generals[1]!, kind === 'war' ? { combatSpecial: name } : { special: name });
      expect(run(next, 1, key, {}, 2 * TICKS_PER_MONTH)).toMatchObject({ message: '58개월 더 기다려야 합니다.' });
      expect(code(run(next, 1, key, {}, 60 * TICKS_PER_MONTH))).toBeNull();
    },
  );

  it('전투 중에는 전투 특기만 비우지 못한다', () => {
    const state = commandWorld();
    Object.assign(state.generals[1]!, { special: '경작', combatSpecial: '무쌍' });
    state.campaign = tacticalFixture().world.campaign!;
    expect(code(run(state, 1, 'reset_war_trait'))).toBe('BATTLE_BUSY');
    expect(code(run(state, 1, 'reset_domestic_trait'))).toBeNull();
  });

  it('단련은 지휘하는 부곡의 병종 숙련을 쌓는다', () => {
    const state = commandWorld();
    // 일취월장, 통솔 경험
    const { next, text } = ok(state, 1, 'drill', {}, 0, fixed(0.1, 0));
    expect(next.generals[1]!.proficiency).toEqual({ 1: 1500 });
    expect(next.generals[1]).toMatchObject({ gold: 99_980, rice: 99_980, experience: 25 });
    expect(text).toBe('단련이 일취월장하여 보병 숙련도가 1,500 향상되었습니다.');
    expect(ok(state, 1, 'drill', {}, 0, fixed(0.5, 0)).text).toBe('단련으로 보병 숙련도가 1,000 향상되었습니다.');
    expect(ok(state, 1, 'drill', {}, 0, fixed(0.9, 0)).text).toContain('지지부진');
  });
  it('단련은 병력, 훈련, 사기, 금, 쌀이 모자라면 거절한다', () => {
    const state = commandWorld(),
      unit = state.campaign!.units[0]!;
    expect(code(run(state, 4, 'drill'))).toBe('NOT_NATION');
    unit.train = 39;
    expect(run(state, 1, 'drill')).toMatchObject({ message: '훈련이 부족합니다.' });
    Object.assign(unit, { train: 40, atmos: 39 });
    expect(run(state, 1, 'drill')).toMatchObject({ message: '사기가 부족합니다.' });
    unit.atmos = 40;
    state.generals[1]!.gold = 19;
    expect(code(run(state, 1, 'drill'))).toBe('NO_GOLD');
    Object.assign(state.generals[1]!, { gold: 20, rice: 19 });
    expect(code(run(state, 1, 'drill'))).toBe('NO_RICE');
    state.campaign!.units = [];
    expect(code(run(state, 1, 'drill'))).toBe('NO_CREW');
  });

  it('견문은 재야도 쓰고 모든 장면이 자원과 부상 한도를 지킨다', () => {
    const state = commandWorld();
    Object.assign(state.generals[4]!, { gold: 100, rice: 100, injury: 70 });
    const seen = new Set<string>();
    for (let seed = 0; seed < 250; seed++) {
      const { next, text } = ok(state, 4, 'travel', {}, 0, createRng(`sight-${seed}`));
      const general = next.generals[4]!;
      seen.add(text.replace('견문 중에 ', ''));
      expect(general.gold).toBeGreaterThanOrEqual(0);
      expect(general.rice).toBeGreaterThanOrEqual(0);
      expect(general.injury).toBeLessThanOrEqual(80);
      expect([30, 60]).toContain(general.experience);
    }
    expect([...seen].sort()).toEqual(TRAVEL_SCENES.flatMap((scene) => scene.texts).sort());
  }, 20_000);
  // 상한에 닿아도 30을 덜어 낸 나머지는 남는다. 다른 명령의 능력치 경험과 같은 규칙이다.
  it('능력 경험이 30 쌓이면 능력치가 1 오르고 100에서 멈춘다', () => {
    const state = commandWorld();
    state.generals[4]!.statExperience = { leadership: 29, strength: 29, intel: 0 };
    // 통솔 장면(누적 가중치 2~4)과 무력 장면(4~6)
    const total = TRAVEL_SCENES.reduce((sum, row) => sum + (row.weight ?? 1), 0);
    const leader = ok(state, 4, 'travel', {}, 0, fixed(3 / total, 0)).next;
    expect(leader.generals[4]!.leadership).toBe(100);
    expect(leader.generals[4]!.statExperience!.leadership).toBe(1);
    const fighter = ok(state, 4, 'travel', {}, 0, fixed(5 / total, 0)).next;
    expect(fighter.generals[4]!.strength).toBe(81);
    expect(fighter.generals[4]!.statExperience!.strength).toBe(1);
  });
});
