import { describe, expect, it } from 'vitest';
import { createRng } from '@opensamguk/shared';
import { commandWorld, testUnits } from '../../test/commandFixture';
import { readCampaignState } from '../campaign/state';
import { TICKS_PER_MONTH } from '../clock/constants';
import { applyEffects } from '../commands/effects';
import { applyTreatyInput } from '../diplomacy/treaty';
import { assertLineageFinal } from '../lineage/invariants';
import type { WorldState } from '../model/world';
import { resolverForRuleFeatures } from '../ruleCommands';
import { basicNationCommands, canExecuteBasicNationCommand, nameWidth, NATION_COLORS, scorchRefund } from './nation';

function run(state: WorldState, id: number, key: string, args: unknown = {}, tick = 0) {
  const actor = { generalId: id, target: 'nation' as const, authority: 'office' as const, tick, unitSet: testUnits };
  return resolverForRuleFeatures(state)!.run(state, actor, key, args, createRng(`nation-${tick}`));
}
/** 준비 턴을 모두 채우고 마지막 실행 결과를 준다. */
function finish(state: WorldState, id: number, key: string, args: unknown, turns: number, tick = 0) {
  let current = state;
  for (let turn = 1; ; turn++) {
    const result = run(current, id, key, args, tick + (turn - 1) * TICKS_PER_MONTH);
    if ('code' in result) throw new Error(`${result.code}: ${result.message}`);
    current = applyEffects(current, result.effects);
    readCampaignState(current.campaign, current);
    const text = result.logs.map((log) => log.text).join('\n');
    if (turn === turns) return { next: current, result, text };
    expect(text).toContain(`준비 중 (${turn}/${turns})`);
  }
}
const failure = (state: WorldState, id: number, key: string, args: unknown = {}, tick = 0) => {
  const result = run(state, id, key, args, tick);
  return 'code' in result ? result.code : null;
};
const samples: Record<string, unknown> = {
  nation_flood: { cityKey: 2 },
  nation_false_report: { cityKey: 2 },
  nation_tit_for_tat: { nationId: 2, strategy: 'nation_raid' },
  nation_scorch: { cityKey: 4 },
  nation_rename: { name: '한' },
  nation_flag: { color: '#800000' },
};

describe('AC-INT-31-4 국가 명령 8개', () => {
  it('원장이 없는 기존 월드에서는 모두 꺼져 있고 수뇌만 권한이 있다', () => {
    const state = commandWorld();
    delete state.nationStrategy!.basic;
    for (const { key } of basicNationCommands) {
      expect(failure(state, 1, key, samples[key] ?? {}), key).toBe('COMMAND_DISABLED');
      expect([4, 5, 12, 13].map((level) => canExecuteBasicNationCommand(state, level, key))).toEqual([
        false,
        true,
        true,
        false,
      ]);
    }
    const low = commandWorld();
    for (const { key } of basicNationCommands)
      expect(failure(low, 3, key, key === 'nation_flood' ? { cityKey: 1 } : (samples[key] ?? {})), key).toBe(
        'NOT_RULER',
      );
  });

  it('필사즉생은 우리 부곡만 훈련과 사기를 100으로 올리고 대기를 남긴다', () => {
    const state = commandWorld();
    for (const unit of state.campaign!.units) Object.assign(unit, { train: 30, atmos: 30 });
    const { next } = finish(state, 1, 'nation_desperate', {}, 3);
    expect(next.campaign!.units.map((unit) => [unit.train, unit.atmos])).toEqual([
      [100, 100],
      [30, 30],
      [30, 30],
    ]);
    expect(next.generals[1]).toMatchObject({ experience: 15, dedication: 15 });
    expect(next.nationStrategy!.nations[1]).toEqual({
      strategicUntil: 11,
      // 대기 89달에서 준비한 두 턴을 뺀다.
      commands: { nation_desperate: 2 + Math.round(Math.sqrt(80) * 10) - 2 },
    });
    expect(failure(next, 1, 'nation_flood', { cityKey: 2 }, 3 * TICKS_PER_MONTH)).toBe('BAD_STATE');
    state.diplomacies = [];
    expect(run(state, 1, 'nation_desperate')).toMatchObject({ code: 'NOT_WAR', message: '전쟁 중이 아닙니다.' });
  });

  it('수몰은 교전국 도시의 수비와 성벽을 20%로 줄이고 두 나라에 기록한다', () => {
    const state = commandWorld();
    Object.assign(state.cities[2]!, { defence: 500, wall: 800 });
    const { next, result, text } = finish(state, 1, 'nation_flood', { cityKey: 2 }, 3);
    expect(next.cities[2]).toMatchObject({ defence: 100, wall: 160 });
    expect(text).toBe('도시2에 수몰을 발동했습니다.');
    expect(result.history).toMatchObject([
      { nationId: 1, text: '장수1이(가) 도시2에 수몰을 발동했습니다.' },
      { nationId: 2, text: '국가1의 장수1이(가) 아국의 도시2에 수몰을 발동했습니다.' },
    ]);
    expect(result.reports).toMatchObject(
      [2, 3].map((id) => ({ generalId: id, text: '도시2에 수몰이 발동되었습니다.' })),
    );
    expect(next.nationStrategy!.nations[1]!.commands.nation_flood).toBe(2 + Math.round(Math.sqrt(40) * 10) - 2);
    expect(failure(state, 1, 'nation_flood', { cityKey: 1 })).toBe('BAD_TARGET');
    expect(failure(state, 1, 'nation_flood', { cityKey: 3 })).toBe('BAD_TARGET');
    state.diplomacies[0]!.state = 'DECLARED';
    expect(failure(state, 1, 'nation_flood', { cityKey: 2 })).toBe('NOT_WAR');
  });

  it('허보는 선포 중에도 상대 도시의 장수들을 그 나라의 보급 도시로 흩는다', () => {
    const state = commandWorld();
    state.diplomacies[0]!.state = 'DECLARED';
    Object.assign(state.cities[3]!, { nationId: 2, supplied: true });
    state.generals[4]!.cityKey = 2;
    const { next, result } = finish(state, 1, 'nation_false_report', { cityKey: 2 }, 2);
    expect(result.reports!.map((row) => row.generalId)).toEqual([2, 3]);
    for (const id of [2, 3]) expect([2, 3]).toContain(next.generals[id]!.cityKey);
    expect(next.generals[4]!.cityKey).toBe(2);
    expect(next.generals[1]!.experience).toBe(10);
    // 보급 도시가 하나뿐이면 갈 곳이 없어 그대로 남는다.
    state.cities[3]!.nationId = null;
    expect(finish(state, 1, 'nation_false_report', { cityKey: 2 }, 2).next.generals[2]!.cityKey).toBe(2);
    state.diplomacies = [];
    expect(failure(state, 1, 'nation_false_report', { cityKey: 2 })).toBe('NOT_WAR');
  });

  it('의병모집은 초반 3년 뒤에 스무 살 장수를 국가 평균 경험으로 모은다', () => {
    const state = commandWorld(),
      tick = 36 * TICKS_PER_MONTH;
    expect(failure(state, 1, 'nation_volunteers', {}, tick - 1)).toBe('PROTECTED');
    const { next } = finish(state, 1, 'nation_volunteers', {}, 3, tick);
    const added = Object.values(next.generals).filter((row) => row.id > 4);
    expect(added).toHaveLength(3);
    for (const row of added)
      expect(row).toMatchObject({
        nationId: 1,
        cityKey: 1,
        age: 20,
        officerLevel: 1,
        experience: 2000,
        dedication: 2000,
        birthYear: 174,
        deathYear: 204,
      });
    for (const row of added)
      expect(next.nationStrategy!.basic!.generals[row.id]).toMatchObject({
        origin: 'volunteer',
        domestic: { nextAge: 19 },
        war: { nextAge: 19 },
      });
    expect(new Set(added.map((row) => row.name)).size).toBe(3);
    expect(() => assertLineageFinal(next, tick + 2 * TICKS_PER_MONTH)).not.toThrow();
    Object.assign(state.generals[1]!, { experience: 3000.9, dedication: 0 });
    state.generals[1]!.proficiency = { 1: 80 };
    const seasoned = finish(state, 1, 'nation_volunteers', {}, 3, tick).next;
    // 국가 평균을 버림하고 0이면 2000으로 둔다. 숙련은 한 병과에 8분의 5를 준다.
    expect(seasoned.generals[5]).toMatchObject({ experience: 3000, dedication: 2000 });
    const { 5: fifth, ...shared } = seasoned.generals[5]!.proficiency!;
    expect(fifth).toBe(0);
    expect(Object.values(shared).sort((a, b) => a - b)).toEqual([10, 10, 10, 50]);
    state.lineage!.config.limits.maxGenerals = 4;
    expect(failure(state, 1, 'nation_volunteers', {}, tick)).toBe('AT_MAX');
  });

  it('피장파장은 상대의 전략을 60개월, 우리 전략을 72개월 묶는다', () => {
    const state = commandWorld();
    state.nationStrategy!.nations[2] = { strategicUntil: 0, commands: { nation_raid: 20 } };
    const args = { nationId: 2, strategy: 'nation_raid' };
    const { next } = finish(state, 1, 'nation_tit_for_tat', args, 2);
    expect(next.nationStrategy!.nations[2]!.commands.nation_raid).toBe(80);
    expect(next.nationStrategy!.nations[1]).toEqual({
      // 국가 전체의 전략 기한은 그대로다.
      strategicUntil: 0,
      commands: { nation_raid: 73, nation_tit_for_tat: 8 },
    });
    expect(failure(state, 1, 'nation_tit_for_tat', { ...args, strategy: 'nation_tit_for_tat' })).toBe('BAD_ARGS');
    expect(failure(state, 1, 'nation_tit_for_tat', { ...args, nationId: 1 })).toBe('BAD_TARGET');
    state.nationStrategy!.nations[1] = { strategicUntil: 0, commands: { nation_raid: 5 } };
    expect(run(state, 1, 'nation_tit_for_tat', args)).toMatchObject({
      message: '그 전략은 아직 쓸 수 없습니다.',
    });
    state.diplomacies = [];
    expect(failure(state, 1, 'nation_tit_for_tat', args)).toBe('NOT_WAR');
  });

  it('초토화는 도시를 비우고 국고를 채우며 24개월 동안 원조와 초토화를 막는다', () => {
    const state = commandWorld();
    state.diplomacies = [];
    Object.assign(state.cities[4]!, { supplied: true, agriculture: 500, commerce: 1000, trust: 30, wall: 900 });
    expect(scorchRefund(state.cities[4]!)).toBe(Math.floor((20_000 / 5) * 0.8 * 1.3 * 0.4));
    expect(scorchRefund({ ...state.cities[4]!, securityMax: 0 })).toBe(Math.floor((20_000 / 5) * 0.8 * 1.3));
    // 도시4는 수도와 떨어져 있어 보급을 다시 세지 않도록 준비만 확인하고 마지막 달을 실행한다.
    state.cities[2]!.nationId = 1;
    state.cities[3]!.nationId = 1;
    state.generals[2]!.cityKey = 1;
    state.generals[3]!.cityKey = 1;
    for (const key of [2, 3]) state.cities[key]!.supplied = true;
    Object.assign(state.generals[1]!, { experience: 1000 });
    const { next } = finish(state, 1, 'nation_scorch', { cityKey: 4 }, 3);
    expect(next.cities[4]).toMatchObject({
      nationId: null,
      population: 5000,
      agriculture: 100,
      commerce: 200,
      security: 100,
      defence: 100,
      wall: 450,
      trust: 50,
    });
    expect(next.nations[1]).toMatchObject({ gold: 101_664, rice: 101_664 });
    expect(next.generals[1]!.experience).toBe(915);
    const month = 3 * TICKS_PER_MONTH;
    expect(run(next, 1, 'nation_scorch', { cityKey: 3 }, month)).toMatchObject({
      message: '외교 제한 기간이 남아 있습니다.',
    });
    const aid = { nationId: 2, resource: 'gold', amount: 10 };
    expect(run(next, 1, 'nation_aid', aid, month)).toMatchObject({ message: '외교 제한 중입니다.' });
    expect(run(next, 2, 'nation_aid', { ...aid, nationId: 1 }, month)).toMatchObject({
      message: '상대국이 외교 제한 중입니다.',
    });
    // 원조를 하면 준 국가의 외교가 12개월 막힌다.
    const helped = finish(next, 1, 'nation_aid', aid, 1, 26 * TICKS_PER_MONTH).next;
    expect(helped.nationStrategy!.basic!.nations[1]!.diplomacyFrom).toBe(38);
    expect(run(helped, 1, 'nation_aid', aid, 37 * TICKS_PER_MONTH)).toMatchObject({ message: '외교 제한 중입니다.' });
    expect(failure(helped, 2, 'nation_aid', { ...aid, nationId: 1 }, 38 * TICKS_PER_MONTH)).toBeNull();
  });
  it('AC-INT-32-1 초토화, 원조 명령, 조약 원조는 같은 외교 제한을 본다', () => {
    const base = () => {
      const state = commandWorld();
      state.diplomacies = [];
      Object.assign(state.cities[4]!, { supplied: true });
      Object.assign(state.nations[1]!, { level: 1, isNpc: false });
      Object.assign(state.nations[2]!, { isNpc: false });
      for (const key of [2, 3]) Object.assign(state.cities[key]!, { nationId: 1, supplied: true });
      state.generals[2]!.cityKey = state.generals[3]!.cityKey = 1;
      return state;
    };
    const clause = { kind: 'tribute' as const, payerNationId: 1, gold: 10, rice: 10, months: 1 };
    const propose = (state: WorldState, tick: number) =>
      applyTreatyInput(
        state,
        { kind: 'treaty.propose', generalId: 1, payload: { toNationId: 2, clauses: [clause] } },
        { tick, sequence: 10 },
      );
    const month = 3 * TICKS_PER_MONTH;
    const scorched = finish(base(), 1, 'nation_scorch', { cityKey: 4 }, 3).next;
    expect(propose(base(), month)).toMatchObject({ ok: true });
    expect(propose(scorched, month)).toMatchObject({ ok: false, result: { code: 'DIPLOMATIC_COOLDOWN' } });
    expect(propose(scorched, 26 * TICKS_PER_MONTH)).toMatchObject({ ok: true });

    const offered = propose(base(), 0);
    if (!offered.ok) throw new Error(offered.result.message);
    const agreed = applyTreatyInput(
      offered.state,
      { kind: 'treaty.respond', generalId: 2, payload: { treatyId: '10', accept: true } },
      { tick: 0, sequence: 11 },
    );
    if (!agreed.ok) throw new Error(agreed.result.message);
    const aided = agreed.state;
    expect(aided.nations[1]!.diplomaticAidUntilMonth).toBe(12);
    expect(run(aided, 1, 'nation_scorch', { cityKey: 4 }, month)).toMatchObject({
      message: '외교 제한 기간이 남아 있습니다.',
    });
    const aid = { nationId: 2, resource: 'gold', amount: 10 };
    expect(run(aided, 1, 'nation_aid', aid, month)).toMatchObject({ message: '외교 제한 중입니다.' });
    expect(failure(aided, 1, 'nation_aid', aid, 12 * TICKS_PER_MONTH)).toBeNull();
  });
  it('초토화는 수도, 남의 도시, 교전 중, 끊긴 보급을 거절한다', () => {
    const state = commandWorld();
    state.cities[4]!.supplied = true;
    expect(run(state, 1, 'nation_scorch', { cityKey: 4 })).toMatchObject({ message: '평시에만 할 수 있습니다.' });
    state.diplomacies = [];
    expect(failure(state, 1, 'nation_scorch', { cityKey: 1 })).toBe('BAD_TARGET');
    expect(failure(state, 1, 'nation_scorch', { cityKey: 2 })).toBe('BAD_TARGET');
    state.cities[4]!.supplied = false;
    expect(failure(state, 1, 'nation_scorch', { cityKey: 4 })).toBe('NO_SUPPLY');
  });

  /** 국가1을 황제국으로 만든다. */
  function empire() {
    const state = commandWorld();
    state.governance!.throne = { emperorGeneralId: 1, emperorNationId: 1, sinceTick: 0 };
    return state;
  }
  const closed = { code: 'BAD_STATE', message: '더는 바꿀 수 없습니다.' };
  it('국호변경은 황제국이 한 번만, 전각 9자까지, 겹치지 않는 이름으로 한다', () => {
    expect(run(commandWorld(), 1, 'nation_rename', { name: '후한' })).toMatchObject(closed);
    const state = empire();
    const { next, text } = finish(state, 1, 'nation_rename', { name: '후한' }, 1);
    expect(next.nations[1]!.name).toBe('후한');
    expect(text).toBe('국가1이(가) 국호를 후한으로 바꿨습니다.');
    expect(next.generals[1]).toMatchObject({ experience: 5, dedication: 5 });
    expect(run(next, 1, 'nation_rename', { name: '촉' })).toMatchObject(closed);
    expect(run(state, 1, 'nation_rename', { name: '국가2' })).toMatchObject({
      message: '같은 국호를 쓰는 곳이 이미 있습니다.',
    });
    expect(nameWidth('가나다abc')).toBe(9);
    for (const name of ['', '가나다라마바사아자차', 'a'.repeat(19), '<b>'])
      expect(failure(state, 1, 'nation_rename', { name }), name).toBe('BAD_ARGS');
    for (const name of ['가나다라마바사아자', ' ', '풍년F&B'])
      expect(finish(state, 1, 'nation_rename', { name }, 1).next.nations[1]!.name).toBe(name);
  });

  it('국기변경은 원작 33색에서 건국 때 한 번, 황제가 되어 한 번 한다', () => {
    expect(NATION_COLORS).toHaveLength(33);
    expect(new Set(NATION_COLORS).size).toBe(33);
    expect(run(commandWorld(), 1, 'nation_flag', { color: '#800000' })).toMatchObject(closed);
    const state = empire();
    const { next } = finish(state, 1, 'nation_flag', { color: NATION_COLORS[1] }, 1);
    expect(next.nations[1]!.color).toBe('#800000');
    expect(run(next, 1, 'nation_flag', { color: '#008000' })).toMatchObject(closed);
    // 지금과 같은 색도 고를 수 있다.
    expect(failure(state, 1, 'nation_flag', { color: '#FF0000' })).toBeNull();
    expect(failure(state, 1, 'nation_flag', { color: '#123456' })).toBe('BAD_ARGS');
  });

  it('건국한 국가는 국기를 한 번 바꿀 수 있고 72개월 동안 외교 제한을 받는다', () => {
    const establish = (state: WorldState) => {
      const step = (from: WorldState, tick: number, key: string, args: unknown) => {
        const result = resolverForRuleFeatures(from)!.run(
          from,
          { generalId: 4, tick, unitSet: testUnits },
          key,
          args,
          createRng('found'),
        );
        if ('code' in result) throw new Error(result.message);
        return applyEffects(from, result.effects);
      };
      state.cities[3]!.level = 5;
      const raised = step(state, 0, 'uprising', {});
      Object.assign(raised.generals[3]!, { nationId: raised.generals[4]!.nationId, officerLevel: 1 });
      return step(raised, TICKS_PER_MONTH, 'found', { name: '새나라', color: '#FF0000' });
    };
    const founded = establish(commandWorld()),
      id = founded.generals[4]!.nationId!;
    expect(founded.nationStrategy!.basic!.nations[id]).toEqual({ founded: true, diplomacyFrom: 72 });
    expect(run(founded, 4, 'nation_rename', { name: '다른나라' })).toMatchObject(closed);
    const aid = { nationId: 2, resource: 'gold', amount: 10 };
    expect(run(founded, 4, 'nation_aid', aid, 71 * TICKS_PER_MONTH)).toMatchObject({ message: '외교 제한 중입니다.' });
    const { next } = finish(founded, 4, 'nation_flag', { color: '#800000' }, 1);
    expect(run(next, 4, 'nation_flag', { color: '#008000' })).toMatchObject(closed);
    // 황제가 되면 다시 한 번 열린다.
    next.governance!.throne = { emperorGeneralId: 4, emperorNationId: id, sinceTick: 0 };
    expect(failure(next, 4, 'nation_flag', { color: '#008000' })).toBeNull();
    const old = commandWorld();
    delete old.nationStrategy!.basic;
    expect(establish(old).nationStrategy).not.toHaveProperty('basic');
  });
});
