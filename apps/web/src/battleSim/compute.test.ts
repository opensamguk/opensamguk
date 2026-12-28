import { BALANCE, simulateBattle, unitSetSchema, commanderBattleModifiers, combatSpecialty } from '@opensamguk/rules';
import { createRng } from '@opensamguk/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCompute, createWorkerHandler } from './compute';
import { TEST_UNIT_SET } from './testUnitSet';
import { GENERAL_CREW_MAX, LIMITS, type BattleRunRequest } from './request';

// T4-34 E1. compute가 main의 simulateBattle(input, createRng(seed))를 그대로 한 번 부르는지 같은 함수와 대조한다.
// simulateBattle은 원본을 부르는 spy로 감싸 잘못된 입력에서 부르지 않는지도 본다.
vi.mock('@opensamguk/rules', async (importOriginal) => {
  const original = await importOriginal<typeof import('@opensamguk/rules')>();
  return { ...original, simulateBattle: vi.fn(original.simulateBattle) };
});

// 병종표는 단위 시험 고정물이다 (T4-86). 실제 월드 병종표는 e2e/battleSim.spec.ts가 DB 값으로 본다.
const RAW_UNIT_SET: unknown = TEST_UNIT_SET;
const unitSet = unitSetSchema.parse(RAW_UNIT_SET);
const compute = createCompute(RAW_UNIT_SET);

describe('AC-INT-11 통합판의 단일 교전', () => {
  it.each([0, 50, 100])('지휘관 보정 %i는 엔진과 같은 함수로 한 번 적용하고 원래 두 값을 답한다', (value) => {
    const commanders = {
      attacker: { leadership: value, strength: 100 - value },
      defender: { leadership: 100 - value, strength: value },
    };
    const message = general({ commanders });
    const original = structuredClone(message);
    const expected = simulateBattle(
      {
        attacker: message.attacker,
        defender: message.defender,
        attackerTech: message.attackerTech,
        defenderTech: message.defenderTech,
        unitSet,
        attackerModifiers: commanderBattleModifiers(commanders.attacker),
        defenderModifiers: commanderBattleModifiers(commanders.defender),
      },
      createRng(message.seed),
    );
    const reply = compute(message);
    expect(reply).toMatchObject({
      type: 'result',
      input: { commanders },
      attacker: expected.attacker,
      defender: expected.defender,
    });
    expect(compute(message)).toEqual(reply);
    expect(message).toEqual(original);
  });
  it('요청한 교전 단계는 엔진의 단계별 병력 손실을 돌려준다', () => {
    const message = general({ recordPhases: true });
    const reply = compute(message);
    expect(reply).toMatchObject({ type: 'result', input: { recordPhases: true } });
    if (reply.type !== 'result') throw new Error('교전 결과가 없습니다.');
    expect(reply.phases?.some(({ kind }) => kind === 'exchange')).toBe(true);
    expect(reply.phases?.reduce((total, phase) => total + phase.attackerLoss, 0)).toBe(
      message.attacker.crew - reply.attacker.crew,
    );
    expect(reply.phases?.reduce((total, phase) => total + phase.defenderLoss, 0)).toBe(
      message.defender.crew - reply.defender.crew,
    );
    expect(compute({ ...message, recordPhases: false })).toMatchObject({ type: 'error', field: 'recordPhases' });
  });

  it('가져온 성격과 전투 특기와 숙련은 엔진과 같은 전투 값으로 적용한다', () => {
    const attackerTraits = { personality: '대의', specialty: '돌격', proficiency: { '1': 44625 } };
    const message = general({ attackerTraits });
    const expected = simulateBattle(
      {
        attacker: message.attacker,
        defender: message.defender,
        attackerTech: message.attackerTech,
        defenderTech: message.defenderTech,
        unitSet,
        attackerReadiness: { train: -5 },
        attackerSpecialty: combatSpecialty('돌격'),
        attackerProficiency: attackerTraits.proficiency,
      },
      createRng(message.seed),
    );
    expect(compute(message)).toMatchObject({
      type: 'result',
      input: { attackerTraits },
      attacker: expected.attacker,
      defender: expected.defender,
    });
    const crewAfter = (wins: number) => {
      const reply = compute(general({ attackerTraits: { specialty: '무쌍', wins } }));
      if (reply.type !== 'result') throw Error(JSON.stringify(reply));
      return reply.defender.crew;
    };
    expect(crewAfter(40)).toBeLessThan(crewAfter(0));
    expect(compute(general({ attackerTraits: { wins: -1 } }))).toMatchObject({ field: 'attackerTraits.wins' });
    expect(compute(general({ attackerTraits: { proficiency: { '0': 1 } } }))).toMatchObject({
      type: 'error',
      field: 'attackerTraits.proficiency.0',
    });
  });

  it('불러온 전투계략과 유산은 교전 계산의 실제 입력에 들어간다', () => {
    const tactics = { leadership: 30, strength: 50, intel: 100 };
    const heritage = { tactics: 5, opponentEvasion: 4 };
    const message = general({ recordPhases: true, attackerTraits: { tactics, heritage } });
    expect(compute(message)).toMatchObject({ type: 'result', phases: expect.any(Array) });
    expect(simulateBattle).toHaveBeenLastCalledWith(
      expect.objectContaining({ attackerTactics: tactics, attackerHeritage: heritage, recordPhases: true }),
      expect.anything(),
    );
    expect(compute(general({ attackerTraits: { heritage: { tactics: 6 } } }))).toMatchObject({
      type: 'error',
      field: 'attackerTraits.heritage.tactics',
    });
  });

  it('INT-26 가져온 장비 효과로 교전을 계산하고 범위를 벗어난 입력을 거절한다', () => {
    const equipment = {
      damageFactor: 1.2,
      extraPhases: -1,
      snipe: { chance: 1, morale: 20, injury: [20, 40] as const },
    };
    const message = general({ recordPhases: true, attackerTraits: { equipment } });
    expect(compute(message)).toMatchObject({
      type: 'result',
      phases: [{ attackerSniped: true }, ...Array.from({ length: 8 }, () => expect.any(Object))],
    });
    expect(simulateBattle).toHaveBeenLastCalledWith(
      expect.objectContaining({ attackerEquipment: equipment }),
      expect.anything(),
    );
    expect(compute(general({ attackerTraits: { equipment: { extraPhases: 4 } } }))).toMatchObject({
      type: 'error',
      field: 'attackerTraits.equipment',
    });
  });

  it('월드의 병종 상성 규칙을 그대로 적용한다', () => {
    expect(compute(general({ coefMode: 'multiply' }))).toMatchObject({
      type: 'result',
      input: { coefMode: 'multiply' },
    });
    expect(simulateBattle).toHaveBeenLastCalledWith(
      expect.objectContaining({ coefMode: 'multiply' }),
      expect.anything(),
    );
  });

  it('성벽에는 가짜 지휘관을 만들지 않고 공격 지휘관만 보정한다', () => {
    const commanders = { attacker: { leadership: 78, strength: 80 } };
    const message = wall({ commanders });
    const expected = simulateBattle(
      {
        attacker: message.attacker,
        defender: message.defender,
        attackerTech: message.attackerTech,
        defenderTech: message.defenderTech,
        defence: message.defence!,
        unitSet,
        attackerModifiers: commanderBattleModifiers(commanders.attacker),
      },
      createRng(message.seed),
    );
    expect(compute(message)).toMatchObject({
      type: 'result',
      input: { commanders },
      attacker: expected.attacker,
      defender: expected.defender,
    });
    expect(compute(wall({ commanders: { ...commanders, defender: { leadership: 50, strength: 50 } } }))).toMatchObject({
      type: 'error',
      code: 'INVALID_INPUT',
      field: 'commanders.defender',
    });
  });
  it.each([
    { attacker: { leadership: 50, strength: 50 } },
    { attacker: { leadership: 50, strength: 50 }, defender: { leadership: -1, strength: 50 } },
    { attacker: { leadership: 101, strength: 50 }, defender: { leadership: 50, strength: 50 } },
    { attacker: { leadership: 50, strength: 50, intel: 50 }, defender: { leadership: 50, strength: 50 } },
  ])('누락, 경계 밖, 관련 없는 능력치 입력은 계산하지 않는다 %#', (commanders) => {
    vi.mocked(simulateBattle).mockClear();
    expect(compute({ ...general(), commanders })).toMatchObject({ type: 'error', code: 'INVALID_INPUT' });
    expect(simulateBattle).not.toHaveBeenCalled();
  });
});

function general(overrides: Partial<BattleRunRequest> = {}): BattleRunRequest {
  return {
    type: 'run',
    requestId: 1,
    seed: '1',
    attacker: { crew: 1000, crewType: 1100, train: 50, atmos: 50 },
    defender: { crew: 1000, crewType: 1100, train: 50, atmos: 50 },
    attackerTech: 0,
    defenderTech: 0,
    ...overrides,
  };
}
function wall(overrides: Partial<BattleRunRequest> = {}): BattleRunRequest {
  return general({ defender: { crew: 3000, crewType: 1000, train: 100, atmos: 100 }, defence: 2000, ...overrides });
}

beforeEach(() => {
  vi.mocked(simulateBattle).mockClear();
});

describe('compute와 simulateBattle의 차등', () => {
  it('상한 상수가 rules의 BALANCE와 같다', () => {
    expect(LIMITS.MAX_TECH).toBe(BALANCE.MAX_TECH);
    expect(LIMITS.CREW_PER_LEADERSHIP).toBe(BALANCE.CREW_PER_LEADERSHIP);
    expect(GENERAL_CREW_MAX).toBe(100 * BALANCE.CREW_PER_LEADERSHIP);
  });

  it('시드 200개 이상과 장수·성벽 입력에서 결과가 같은 입력의 simulateBattle과 깊게 같다', () => {
    const generals = unitSet.crewTypes.filter((u) => u.armType > 0).map((u) => u.id);
    let cases = 0;
    for (let i = 0; i < 240; i++) {
      const seed = `seed-${i}-${'가'.repeat(i % 3)}`;
      const attacker = {
        crew: 1 + ((i * 137) % GENERAL_CREW_MAX),
        crewType: generals[i % generals.length]!,
        train: (i * 7) % 101,
        atmos: (i * 11) % 101,
      };
      const defenderGeneral = {
        crew: 1 + ((i * 251) % GENERAL_CREW_MAX),
        crewType: generals[(i + 1) % generals.length]!,
        train: (i * 13) % 101,
        atmos: (i * 17) % 101,
      };
      const attackerTech = (i * 97) % (BALANCE.MAX_TECH + 1);
      const defenderTech = (i * 59) % (BALANCE.MAX_TECH + 1);
      const requests: BattleRunRequest[] = [
        general({ requestId: i + 1, seed, attacker, defender: defenderGeneral, attackerTech, defenderTech }),
        wall({
          requestId: i + 1,
          seed,
          attacker,
          defender: { crew: 1 + ((i * 331) % LIMITS.WALL_MAX), crewType: 1000, train: 100, atmos: 100 },
          defence: (i * 71) % (LIMITS.WALL_MAX + 1),
          attackerTech,
          defenderTech,
        }),
      ];
      for (const request of requests) {
        const { type, requestId, seed: s, ...input } = request;
        expect(type).toBe('run');
        const expected = simulateBattle({ ...input, unitSet }, createRng(s));
        const reply = compute(request);
        expect(reply).toEqual({
          type: 'result',
          requestId,
          seed: s,
          input,
          unitSetId: 't486-fixture',
          attacker: expected.attacker,
          defender: expected.defender,
        });
        cases++;
      }
    }
    expect(cases).toBe(480);
  });

  it('같은 요청 두 번의 결과가 같고 시드가 다르면 결과가 달라질 수 있다', () => {
    const first = compute(general({ seed: 'same' }));
    expect(compute(general({ seed: 'same' }))).toEqual(first);
    const outcomes = new Set(
      Array.from({ length: 20 }, (_, i) => {
        const reply = compute(general({ seed: `other-${i}` }));
        return reply.type === 'result' ? JSON.stringify([reply.attacker, reply.defender]) : 'error';
      }),
    );
    expect(outcomes.has('error')).toBe(false);
    expect(outcomes.size).toBeGreaterThan(1);
  });

  it('받은 객체에 남는 칸이 섞이지 않고 결과 input은 검사를 지난 값만 담는다', () => {
    const reply = compute(general());
    expect(reply.type).toBe('result');
    if (reply.type === 'result')
      expect(Object.keys(reply.input).sort()).toEqual(['attacker', 'attackerTech', 'defender', 'defenderTech']);
    const walled = compute(wall());
    if (walled.type === 'result') expect(walled.input.defence).toBe(2000);
  });
});

describe('잘못된 입력', () => {
  const g = general();
  const cases: Array<[string, unknown, string]> = [
    ['NaN 병력', { ...g, attacker: { ...g.attacker, crew: Number.NaN } }, 'attacker.crew'],
    ['Infinity 기술', { ...g, attackerTech: Number.POSITIVE_INFINITY }, 'attackerTech'],
    ['음수 훈련', { ...g, defender: { ...g.defender, train: -1 } }, 'defender.train'],
    ['소수 사기', { ...g, attacker: { ...g.attacker, atmos: 1.5 } }, 'attacker.atmos'],
    ['문자열 병력', { ...g, attacker: { ...g.attacker, crew: '1000' } }, 'attacker.crew'],
    ['빠진 칸', { ...g, defenderTech: undefined }, 'defenderTech'],
    ['남는 칸', { ...g, unitSet: {} }, 'unitSet'],
    ['병력 안의 남는 칸', { ...g, attacker: { ...g.attacker, leadership: 1 } }, 'attacker.leadership'],
    ['병력 범위 밖', { ...g, attacker: { ...g.attacker, crew: GENERAL_CREW_MAX + 1 } }, 'attacker.crew'],
    ['병력 0', { ...g, defender: { ...g.defender, crew: 0 } }, 'defender.crew'],
    ['기술 범위 밖', { ...g, defenderTech: LIMITS.MAX_TECH + 1 }, 'defenderTech'],
    ['없는 병종 9999', { ...g, attacker: { ...g.attacker, crewType: 9999 } }, 'attacker.crewType'],
    ['공격 쪽 성벽 1000', { ...g, attacker: { ...g.attacker, crewType: 1000 } }, 'attacker.crewType'],
    ['성벽인데 훈련 99', { ...wall(), defender: { ...wall().defender, train: 99 } }, 'defender.train'],
    ['성벽인데 defence 없음', { ...wall(), defence: undefined }, 'defence'],
    ['성벽 값 범위 밖', { ...wall(), defender: { ...wall().defender, crew: LIMITS.WALL_MAX + 1 } }, 'defender.crew'],
    ['장수인데 defence', { ...g, defence: 0 }, 'defence'],
    ['빈 시드', { ...g, seed: '' }, 'seed'],
    ['65자 시드', { ...g, seed: 'a'.repeat(65) }, 'seed'],
    ['문자열이 아닌 시드', { ...g, seed: 1 }, 'seed'],
    ['종류가 다름', { ...g, type: 'other' }, 'type'],
  ];
  for (const [name, message, field] of cases) {
    it(`${name}이면 INVALID_INPUT과 칸 이름을 답하고 simulateBattle을 부르지 않는다`, () => {
      const reply = compute(message);
      expect(reply).toEqual({ type: 'error', requestId: 1, code: 'INVALID_INPUT', field });
      expect(simulateBattle).not.toHaveBeenCalled();
    });
  }

  it('정수가 아닌 requestId는 requestId null로 답한다', () => {
    for (const requestId of [1.5, 0, -1, '1', Number.NaN, undefined]) {
      expect(compute({ ...g, requestId })).toEqual({
        type: 'error',
        requestId: null,
        code: 'INVALID_INPUT',
        field: 'requestId',
      });
    }
    expect(compute(null)).toMatchObject({ type: 'error', requestId: null, code: 'INVALID_INPUT' });
    expect(compute('run')).toMatchObject({ type: 'error', requestId: null, code: 'INVALID_INPUT' });
    expect(simulateBattle).not.toHaveBeenCalled();
  });
});

describe('병종표 오류', () => {
  const base = JSON.parse(JSON.stringify(RAW_UNIT_SET)) as {
    defaultCrewTypeId: number;
    crewTypes: Array<{ id: number; attack: unknown }>;
  };
  const broken: Array<[string, unknown]> = [
    ['schema 위반', { ...base, crewTypes: base.crewTypes.map((u, i) => (i === 0 ? { ...u, attack: 'x' } : u)) }],
    ['id 중복', { ...base, crewTypes: [...base.crewTypes, base.crewTypes[1]] }],
    ['기본 병종 없음', { ...base, defaultCrewTypeId: 4242 }],
    ['병종표 아님', null],
  ];
  for (const [name, raw] of broken) {
    it(`${name}이면 모든 요청에 UNIT_SET_INVALID를 답한다`, () => {
      const bad = createCompute(raw);
      expect(bad(general({ requestId: 7 }))).toEqual({ type: 'error', requestId: 7, code: 'UNIT_SET_INVALID' });
      expect(bad(wall({ requestId: 8 }))).toEqual({ type: 'error', requestId: 8, code: 'UNIT_SET_INVALID' });
      expect(simulateBattle).not.toHaveBeenCalled();
    });
  }
});

describe('T4-86 Worker 메시지 처리', () => {
  it('rules 전 실행은 UNIT_SET_INVALID이고 simulateBattle을 부르지 않는다', () => {
    const handle = createWorkerHandler();
    expect(handle(general({ requestId: 3 }))).toEqual({ type: 'error', requestId: 3, code: 'UNIT_SET_INVALID' });
    expect(simulateBattle).not.toHaveBeenCalled();
  });

  it('rules에는 답하지 않고 뒤의 실행은 같은 병종표·시드의 simulateBattle과 깊게 같다', () => {
    const handle = createWorkerHandler();
    expect(handle({ type: 'rules', unitSet: RAW_UNIT_SET })).toBeNull();
    for (const request of [general({ seed: 'w-1' }), wall({ seed: 'w-2' })]) {
      const { type, requestId, seed, ...input } = request;
      expect(type).toBe('run');
      const expected = simulateBattle({ ...input, unitSet }, createRng(seed));
      expect(handle(request)).toEqual({
        type: 'result',
        requestId,
        seed,
        input,
        unitSetId: 't486-fixture',
        attacker: expected.attacker,
        defender: expected.defender,
      });
    }
  });

  it('두 번째 rules(다른 병종표)는 버리고 첫 병종표로 계산한다', () => {
    const handle = createWorkerHandler();
    handle({ type: 'rules', unitSet: RAW_UNIT_SET });
    const first = handle(general({ seed: 'keep' }));
    const stronger = {
      ...TEST_UNIT_SET,
      id: 'other',
      crewTypes: TEST_UNIT_SET.crewTypes.map((unit) => (unit.id === 1100 ? { ...unit, attack: 999 } : unit)),
    };
    expect(handle({ type: 'rules', unitSet: stronger })).toBeNull();
    expect(handle(general({ seed: 'keep' }))).toEqual(first);
  });

  it('깨진 병종표 rules 뒤 실행은 UNIT_SET_INVALID다', () => {
    const handle = createWorkerHandler();
    expect(handle({ type: 'rules', unitSet: { ...TEST_UNIT_SET, defaultCrewTypeId: 4242 } })).toBeNull();
    expect(handle(general({ requestId: 5 }))).toEqual({ type: 'error', requestId: 5, code: 'UNIT_SET_INVALID' });
    expect(handle({ type: 'rules' })).toBeNull();
    expect(handle(general({ requestId: 6 }))).toEqual({ type: 'error', requestId: 6, code: 'UNIT_SET_INVALID' });
    expect(simulateBattle).not.toHaveBeenCalled();
  });
});
