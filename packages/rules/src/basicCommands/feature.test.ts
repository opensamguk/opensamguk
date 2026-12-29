import { createRng } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { allRulesInitial } from '../../test/allRulesFixture';
import { commandInitial, commandWorld, testUnits } from '../../test/commandFixture';
import { TICKS_PER_MONTH } from '../clock/constants';
import { rememberResetSpecialty, settleHeritageSpecialties, specialtyAge } from '../heritage/specialty';
import { cloneWorld } from '../model/clone';
import type { WorldState } from '../model/world';
import { chooseGeneralTurn, chooseNationTurn } from '../npc';
import { applyNationTurnsRecord } from '../personnel/inputs';
import { canApproveProposal } from '../personnel/proposals';
import { providedRuleData } from '../providedRuleData';
import { initialReplayState, runReplayAction } from '../replay';
import { resolverForRuleFeatures } from '../ruleCommands';
import { basicGeneralCommands } from './general';
import { DOMESTIC_TRAITS, generalTrait, pickTrait, type TraitKind, WAR_TRAITS } from './growth';
import { BASIC_NATION_KEYS, basicNationCommands } from './nation';
import { initialBasicLedger } from './state';

// core2026 81e101f resources/turn-commands/default.json의 기본 프로필 명령표. 오른쪽은 우리 등록 이름이다.
const ORIGINAL_GENERAL: Readonly<Record<string, string>> = {
  휴식: 'rest',
  che_거병: 'uprising',
  che_임관: 'join',
  che_장수대상임관: 'join_general',
  che_랜덤임관: 'join_random',
  che_귀환: 'return',
  che_건국: 'found',
  che_훈련: 'train',
  che_단련: 'drill',
  che_사기진작: 'morale',
  che_요양: 'heal',
  che_견문: 'travel',
  che_은퇴: 'retire',
  che_내정특기초기화: 'reset_domestic_trait',
  che_전투특기초기화: 'reset_war_trait',
  che_장비매매: 'equipment_trade',
  che_출병: 'attack',
  che_주민선정: 'goodwill',
  che_정착장려: 'settle',
  che_농지개간: 'farm',
  che_상업투자: 'commerce',
  che_기술연구: 'research',
  che_치안강화: 'security',
  che_수비강화: 'defence',
  che_성벽보수: 'wall',
  che_선동: 'incite',
  che_탈취: 'plunder',
  che_파괴: 'sabotage',
  che_화계: 'fire_attack',
  che_인재탐색: 'scout_talent',
  che_등용: 'invite',
  che_징병: 'conscript',
  che_모병: 'recruit',
  che_소집해제: 'dismiss',
  che_첩보: 'spy',
  che_군량매매: 'trade_rice',
  che_물자조달: 'procure',
  che_증여: 'gift',
  che_헌납: 'donate',
  che_이동: 'move',
  che_강행: 'forced_march',
  che_하야: 'resign',
  che_선양: 'abdicate',
  che_해산: 'disband',
  che_숙련전환: 'convert_proficiency',
  che_집합: 'troop_gather',
};
const ORIGINAL_NATION: Readonly<Record<string, string>> = {
  휴식: 'nation_rest',
  che_발령: 'nation_assign',
  che_포상: 'nation_reward',
  che_몰수: 'nation_seize',
  che_물자원조: 'nation_aid',
  che_불가침제의: 'nation_pact',
  che_선전포고: 'nation_declare',
  che_종전제의: 'nation_peace',
  che_불가침파기제의: 'nation_break_pact',
  che_초토화: 'nation_scorch',
  che_천도: 'nation_capital',
  che_증축: 'nation_expand',
  che_감축: 'nation_shrink',
  che_필사즉생: 'nation_desperate',
  che_백성동원: 'nation_mobilize',
  che_수몰: 'nation_flood',
  che_허보: 'nation_false_report',
  che_의병모집: 'nation_volunteers',
  che_이호경식: 'nation_rivalry',
  che_급습: 'nation_raid',
  che_피장파장: 'nation_tit_for_tat',
  che_국기변경: 'nation_flag',
  che_국호변경: 'nation_rename',
  che_부대탈퇴지시: 'nation_troop_expel',
};

describe('AC-INT-31-4 원작 기본 프로필 대조', () => {
  it('새 월드의 등록부에 대응 명령이 모두 있고 목록에 없는 구멍이 없다', () => {
    const resolver = resolverForRuleFeatures(commandWorld())!;
    const keys = {
      general: new Set(resolver.list('general').map((row) => row.key)),
      nation: new Set(resolver.list('nation').map((row) => row.key)),
    };
    const missing = [
      ...Object.entries(ORIGINAL_GENERAL).filter(([, key]) => !keys.general.has(key)),
      ...Object.entries(ORIGINAL_NATION).filter(([, key]) => !keys.nation.has(key)),
    ];
    expect(missing).toEqual([]);
    // 원작 표는 장수 46개, 국가 24개다.
    expect(Object.keys(ORIGINAL_GENERAL).length + Object.keys(ORIGINAL_NATION).length).toBe(70);
    expect(basicGeneralCommands).toHaveLength(10);
    expect(basicNationCommands).toHaveLength(8);
  });
});

describe('AC-INT-31-4 새 월드와 기존 월드', () => {
  it('새 월드는 켜지고 키가 없거나 끈 월드에는 원장이 생기지 않는다', () => {
    const data = providedRuleData(commandInitial(), 60);
    expect(data['turn-commands-v1']).toEqual({ version: 1, enabled: true });
    expect(initialReplayState(commandInitial(), data).state.nationStrategy!.basic).toEqual(initialBasicLedger());
    delete data['turn-commands-v1'];
    expect(initialReplayState(commandInitial(), data).state.nationStrategy).not.toHaveProperty('basic');
    data['turn-commands-v1'] = { version: 1, enabled: false };
    expect(initialReplayState(commandInitial(), data).state.nationStrategy).not.toHaveProperty('basic');
  });
  it('기존 월드의 NPC 후보는 새 규칙을 쓰지 않는다', () => {
    const state = commandWorld();
    delete state.nationStrategy!.basic;
    const context = { tick: 100, unitSet: testUnits, resolver: resolverForRuleFeatures(state) };
    const added = new Set([...basicGeneralCommands, ...basicNationCommands].map((row) => row.key));
    const rows = [
      ...chooseGeneralTurn(state, state.generals[1]!, createRng('old'), context).candidates,
      ...chooseNationTurn(state, state.generals[1]!, createRng('old'), context).candidates,
    ];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((row) => added.has(row.key))).toEqual([]);
  });
  it('재생이 새 장수에게 빈 예턴 30칸과 기본 방침을 주고 같은 결과를 되풀이한다', () => {
    const initial = allRulesInitial();
    const run = () => {
      const replay = initialReplayState(initial);
      const actor = Object.values(replay.state.generals).sort(
        (a, b) => a.nextTurnTick - b.nextTurnTick || a.id - b.id,
      )[0]!;
      actor.gold = 1000;
      replay.turns[actor.id]![0] = { commandKey: 'scout_talent', args: {}, explicit: true };
      return { replay, next: runReplayAction(replay, initial.seed, initial.unitSet) };
    };
    const { replay, next } = run();
    const added = Object.keys(next.state.generals)
      .map(Number)
      .filter((id) => !replay.state.generals[id]);
    // 장수가 적은 판이라 발견 확률이 거의 1이다.
    expect(added).toHaveLength(1);
    const id = added[0]!;
    expect(next.turns[id]).toHaveLength(30);
    expect(next.turns[id]!.every((row) => row.commandKey === 'rest' && row.explicit === false)).toBe(true);
    expect(next.revisions[id]).toBe(0);
    expect(next.policy!.policies[id]).toBe('none');
    expect(run().next).toEqual(next);
    // 새 장수가 있는 판도 다음 정산까지 이어진다.
    let later = next;
    while (later.monthlyTick < 2 * TICKS_PER_MONTH) later = runReplayAction(later, initial.seed, initial.unitSet);
    expect(later.state.generals[id]).toBeDefined();
  });
  it('인사 예약 입력과 제안 승인도 새 국가 명령을 받는다', () => {
    const state = commandWorld();
    const record = {
      generalId: 1,
      kind: 'nationTurns.set',
      status: 'APPLIED',
      sequence: 1,
      payload: {
        office: { nationId: 1, officerLevel: 12, tenure: 0 },
        revision: 0,
        turns: Array.from({ length: 12 }, (_, slot) =>
          slot < 3 ? { commandKey: 'nation_flood', args: { cityKey: 2 } } : { commandKey: 'nation_rest', args: {} },
        ),
      },
      result: { revision: 1 },
    };
    expect(() =>
      applyNationTurnsRecord(state, { 1: { 12: { revision: 0, tenure: 0 } } }, record as never),
    ).not.toThrow();
    for (const { key } of basicNationCommands) {
      expect(canApproveProposal(state, 5, key)).toBe(true);
      expect(canApproveProposal(state, 4, key)).toBe(false);
    }
  });
});

describe('AC-INT-32-5 특기를 얻는 때', () => {
  const settle = (state: WorldState, year: number, month = 1) =>
    settleHeritageSpecialties(state, { year, month }, createRng('trait'));
  const names = (rows: readonly { name: string }[]) => rows.map((row) => row.name);
  const { startYear } = commandWorld();

  it('나이가 찬 장수만 1월에 내정 특기와 전투 특기를 각각 다른 칸에 얻고 기록을 남긴다', () => {
    const state = commandWorld();
    // 191년에 31세다. 전투 특기는 39세, 내정 특기는 35세부터다.
    expect([specialtyAge(31, 'domestic'), specialtyAge(31, 'war')]).toEqual([35, 39]);
    expect(settle(state, startYear + 3)).toEqual([]);
    expect(settle(state, startYear + 4, 2)).toEqual([]);
    const domestic = settle(state, startYear + 4);
    expect(domestic.map((row) => row.generalId)).toEqual([1, 2, 3, 4]);
    for (const { generalId, text } of domestic) {
      const name = generalTrait(state.generals[generalId]!, 'domestic')!;
      expect(names(DOMESTIC_TRAITS)).toContain(name);
      expect(text).toContain(`내정 특기 【${name}】`);
    }
    const before = structuredClone(state.generals);
    expect(settle(state, startYear + 8)).toHaveLength(4);
    for (const id of [1, 2, 3, 4]) {
      expect(names(WAR_TRAITS)).toContain(generalTrait(state.generals[id]!, 'war'));
      expect(state.generals[id]!.special).toBe(before[id]!.special);
    }
    expect(settle(state, startYear + 9)).toEqual([]);
  });

  it('시작 3년 전에는 얻지 못하고 이어받은 장수와 의병은 그 뒤 첫 1월에 얻는다', () => {
    const state = commandWorld();
    const slot = { used: [], nextAge: 0, resetFrom: 0 };
    state.nationStrategy!.basic!.generals[1] = { domestic: slot, war: slot };
    expect(settle(state, startYear + 2)).toEqual([]);
    expect(settle(state, startYear + 3).map((row) => row.generalId)).toEqual([1, 1]);
    // 얻고 나면 원장의 나이는 비운다.
    expect(state.nationStrategy!.basic!.generals[1]).toMatchObject({
      domestic: { nextAge: null },
      war: { nextAge: null },
    });
  });

  it('유산으로 예약한 전투 특기가 뽑기보다 먼저다', () => {
    const state = commandWorld();
    Object.assign(state.generals[1]!, { combatSpecial: null, heritageSpecialty: { next: '저격', resets: 2 } });
    settle(state, startYear + 8);
    expect(state.generals[1]).toMatchObject({ combatSpecial: '저격', heritageSpecialty: { next: null, resets: 2 } });
  });

  it('특기를 얻는 나이는 원작과 같다', () => {
    expect([specialtyAge(22, 'domestic'), specialtyAge(22, 'war'), specialtyAge(24, 'domestic')]).toEqual([27, 32, 29]);
    // 시작 6년 뒤에 들어온 장수는 3년 앞당기고 아무리 빨라도 3년은 기다린다.
    expect([specialtyAge(20, 'war', 6), specialtyAge(20, 'domestic', 6)]).toEqual([27, 23]);
  });

  it('유산으로 초기화한 특기도 원장에 남아 다음에 다시 뽑히지 않는다', () => {
    const state = commandWorld();
    const ledger = rememberResetSpecialty(state.nationStrategy, 1, 'che_무쌍')!;
    expect(ledger.basic!.generals[1]!.war).toEqual({ used: ['무쌍'], nextAge: null, resetFrom: 0 });
    expect(state.nationStrategy!.basic!.generals[1]).toBeUndefined();
    expect(rememberResetSpecialty(state.nationStrategy, 1, null)).toBeNull();
    expect(rememberResetSpecialty(null, 1, '무쌍')).toBeNull();
  });
});

describe('AC-INT-32-5 특기 고르기', () => {
  const draw = (general: Parameters<typeof pickTrait>[0], used: readonly string[] = [], kind: TraitKind = 'war') =>
    new Set(Array.from({ length: 400 }, (_, seed) => pickTrait(general, kind, used, createRng(`pick-${seed}`))));

  it('지력이 높은 장수는 책략 특기를, 무력이 높은 장수는 무력 특기를 얻는다', () => {
    const wise = draw({ leadership: 50, strength: 40, intel: 90 });
    const strong = draw({ leadership: 50, strength: 90, intel: 40 });
    for (const name of ['신산', '반계', '집중']) {
      expect(wise).toContain(name);
      expect(strong).not.toContain(name);
    }
    for (const name of ['무쌍', '격노', '위압']) {
      expect(strong).toContain(name);
      expect(wise).not.toContain(name);
    }
  });
  it('병종 특기는 가장 많이 익힌 병종으로만 나오고 숙련이 없으면 나오지 않는다', () => {
    const general = { leadership: 50, strength: 90, intel: 40 };
    const found = draw({ ...general, proficiency: { 1: 10, 3: 40 } });
    expect(found).toContain('기병');
    expect(found).not.toContain('보병');
    for (const name of ['보병', '궁병', '기병', '공성']) expect(draw(general)).not.toContain(name);
  });
  it('전에 쓴 특기는 건너뛰고 남은 것이 없으면 처음부터 다시 고른다', () => {
    const general = { leadership: 50, strength: 40, intel: 90 };
    expect([...draw(general, ['경작', '상재', '귀모'], 'domestic')]).toEqual(['발명']);
    expect(draw(general, ['경작', '상재', '발명', '귀모'], 'domestic').size).toBeGreaterThan(1);
  });
});

describe('AC-INT-31-4 NPC가 쓰는 명령', () => {
  const choose = (state: WorldState, tick = 0) =>
    chooseNationTurn(state, state.generals[1]!, createRng('npc'), {
      tick,
      unitSet: testUnits,
      resolver: resolverForRuleFeatures(state),
    });
  function war() {
    const state = commandWorld();
    for (const city of Object.values(state.cities))
      if (city.nationId === 1) Object.assign(city, { defence: city.defenceMax, wall: city.wallMax });
    return state;
  }
  it('원작 NPC 군주처럼 국가 전략을 후보로 넣지 않는다', () => {
    const state = war();
    // 지친 부곡, 두꺼운 방비, 모자란 장수처럼 전략을 쓸 만한 형편이어도 고르지 않는다.
    Object.assign(state.campaign!.units[0]!, { train: 20, atmos: 20 });
    Object.assign(state.cities[2]!, { defence: 1000, wall: 1000 });
    const added = new Set<string>(BASIC_NATION_KEYS);
    expect(choose(state, 36 * TICKS_PER_MONTH).candidates.filter((row) => added.has(row.key))).toEqual([]);
  });
  it('전선에서는 모병을 앞지르지 않고 후방에서는 인재탐색과 조달을 후보로 둔다', () => {
    const state = war();
    const general = (world: WorldState) =>
      chooseGeneralTurn(world, world.generals[1]!, createRng('npc'), {
        tick: 0,
        unitSet: testUnits,
        resolver: resolverForRuleFeatures(world),
      }).candidates;
    const added = new Set(basicGeneralCommands.map((row) => row.key));
    const front = general(state).filter((row) => added.has(row.key));
    expect(front.map((row) => row.key).sort()).toEqual(['procure', 'scout_talent', 'travel']);
    expect(Math.max(...front.map((row) => row.score))).toBeLessThan(120);
    const rear = cloneWorld(state);
    rear.cities[2]!.nationId = 1;
    rear.cities[2]!.supplied = true;
    rear.cities[3]!.nationId = 1;
    Object.assign(rear.generals[2]!, { cityKey: 1 });
    Object.assign(rear.generals[3]!, { cityKey: 1 });
    const rows = general(rear).filter((row) => added.has(row.key));
    expect(rows.find((row) => row.key === 'scout_talent')!.score).toBeGreaterThan(75);
  });
});
