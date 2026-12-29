import { describe, expect, it } from 'vitest';
import { rngFor } from '@opensamguk/shared';
import { commandWorld, testUnits } from '../../test/builtinCommandFixture';
import type { WorldState } from '../model/world';
import { applyEffects } from './effects';
import { attack } from './attack';
import { runCommand } from './registry';
import { verifySuccess, verifyFailure } from './contracts';
import { BALANCE } from '../balance';
import { initialEquipment } from '../equipment/state';
import { TEST_EQUIPMENT_CONFIG } from '../equipment/testFixture';

describe('attack', () => {
  it('성공', () => verifySuccess('attack'));
  it('실패', () => verifyFailure('attack'));
  it('INT-26 수극을 첫 상대에게만 쓰고 실제 출병의 장수 부상과 기록에 반영한다', () => {
    const world = commandWorld();
    Object.assign(world.generals[1]!, { crew: 20_000, atmos: 100, rice: 10_000 });
    for (const id of [2, 3]) Object.assign(world.generals[id]!, { crew: 1, atmos: 100 });
    world.cities[2]!.wall = 100_000;
    world.equipment = initialEquipment({
      ...TEST_EQUIPMENT_CONFIG,
      treatmentTool: true,
      moraleTool: true,
      rareEquipment: true,
      fullRareEquipment: true,
    });
    world.equipment.generals['1'] = { tool: { key: 'tool_06', charges: 1 } };
    const result = attack.execute(
      world,
      { generalId: 1, tick: 100, unitSet: testUnits, recordBattleStats: true },
      { cityKey: 2 },
      rngFor('snipe-tool'),
    );
    const after = applyEffects(world, result.effects);
    expect(after.equipment!.generals['1']).toBeUndefined();
    expect(after.generals[2]!.injury).toBeGreaterThanOrEqual(20);
    expect(after.generals[3]!.injury).toBe(world.generals[3]!.injury);
    expect(
      result.reports?.find(({ generalId }) => generalId === 1)?.phases?.filter(({ attackerSniped }) => attackerSniped),
    ).toHaveLength(1);
  });
  it('INT-26 옥벽은 실제 장수 교전에서 금과 쌀을 옮기고 장착 상태를 보존한다', () => {
    const world = commandWorld();
    Object.assign(world.generals[1]!, { crew: 10_000, atmos: 100, gold: 1000, rice: 10_000 });
    Object.assign(world.generals[2]!, { crew: 1, train: 100, atmos: 100, gold: 4000, rice: 7000 });
    world.generals[3]!.crew = 0;
    world.cities[2]!.wall = 0;
    world.equipment = initialEquipment({
      ...TEST_EQUIPMENT_CONFIG,
      treatmentTool: true,
      moraleTool: true,
      rareEquipment: true,
      fullRareEquipment: true,
      rareTools: true,
    });
    world.equipment.generals['1'] = { tool: { key: 'tool_07', charges: 1 } };
    const rng = rngFor('jade-tool');
    const result = attack.execute(
      world,
      { generalId: 1, tick: 100, unitSet: testUnits },
      { cityKey: 2 },
      { ...rng, next: () => 0.1 },
    );
    const after = applyEffects(world, result.effects);
    expect(after.generals[1]!.gold).toBe(1400);
    expect(after.generals[2]!.gold).toBe(3600);
    expect(after.generals[2]!.rice).toBeLessThan(7000);
    expect(after.equipment!.generals['1']?.tool?.key).toBe('tool_07');
    expect(result.reports?.find(({ generalId }) => generalId === 2)?.text).toContain('약탈, 금 400');
  });
  it('INT-26 명마 효과를 실제 출병의 교전 단계와 군량에 반영한다', () => {
    const fight = (horse?: 'horse_07_기주마' | 'horse_07_백상') => {
      const world = commandWorld();
      world.generals[2]!.crew = 0;
      world.generals[3]!.crew = 0;
      world.cities[2]!.wall = 100_000;
      const general = world.generals[1]!;
      general.crew = 10_000;
      general.rice = 10_000;
      general.atmos = 100;
      const unitSet = structuredClone(testUnits);
      unitSet.crewTypes.find(({ id }) => id === 1000)!.attack = 1;
      world.equipment = initialEquipment({
        ...TEST_EQUIPMENT_CONFIG,
        treatmentTool: true,
        moraleTool: true,
        rareEquipment: true,
        fullRareEquipment: true,
      });
      if (horse) world.equipment.generals['1'] = { horse };
      const result = attack.execute(
        world,
        { generalId: 1, tick: 100, unitSet, recordBattleStats: true },
        { cityKey: 2 },
        rngFor('rare-horse'),
      );
      const after = applyEffects(world, result.effects);
      return { phases: result.reports?.[0]?.phases ?? [], rice: after.generals[1]!.rice };
    };
    const plain = fight(),
      giju = fight('horse_07_기주마'),
      baeksang = fight('horse_07_백상');
    expect(giju.phases).toHaveLength(plain.phases.length + 1);
    expect(baeksang.phases).toHaveLength(plain.phases.length - 1);
    expect(baeksang.phases[0]!.defenderLoss).toBeGreaterThan(plain.phases[0]!.defenderLoss);
    expect(baeksang.rice).toBe(10_000 - Math.ceil(10_000 * BALANCE.BATTLE_RICE_PER_CREW * 1.1));
  });
  it('실제 교전은 수비를 끈 장수를 제외하고 조건을 충족한 장수를 포함한다', () => {
    const world = commandWorld();
    Object.assign(world.generals[2]!, { train: 100, atmos: 100, defenseThreshold: 999 });
    Object.assign(world.generals[3]!, { train: 60, atmos: 60, defenseThreshold: 60 });
    const result = runCommand(
      world,
      { generalId: 1, tick: 100, unitSet: testUnits },
      'attack',
      { cityKey: 2 },
      rngFor('defense-stance', 1),
    );
    if ('code' in result) throw Error(result.message);
    expect(result.reports?.map(({ generalId }) => generalId)).toEqual([3]);
  });
});

describe('AC-P2-24 공성 병종의 성벽선제', () => {
  it.each([0, 1, 100_000])('성벽 %i일 때 수비 장수와의 교전 순서를 판정한다', (wall) => {
    const world = commandWorld();
    world.cities[2]!.wall = wall;
    world.generals[1]!.injury = 17;
    // 백마는 전투 뒤 부상을 막는다. 선제 교전이 있던 부상을 바꾸지 않는지만 본다.
    world.equipment!.generals['1'] = { horse: 'horse_07_백마' };
    const unitSet = structuredClone(testUnits);
    unitSet.crewTypes.find(({ id }) => id === world.generals[1]!.crewType)!.effects = ['wallFirst'];
    const result = runCommand(
      world,
      { generalId: 1, tick: 100, unitSet },
      'attack',
      { cityKey: 2 },
      rngFor('che-wall-first', wall),
    );
    if ('code' in result) throw Error(result.message);
    const rounds = result.logs.map((log) => log.text);
    expect(rounds[0]!.includes('성벽 선제 교전')).toBe(wall > 0);
    expect(rounds.findIndex((text) => text.includes('성벽 교전'))).toBe(wall === 0 ? 2 : wall === 1 ? -1 : 3);
    expect(result.reports?.map(({ generalId }) => generalId)).toEqual([2, 3]);
    const state = applyEffects(world, result.effects);
    expect(state.generals[1]!.injury).toBe(17);
    expect(state.cities[2]!.nationId).toBe(wall > 1 ? 2 : 1);
  });
});

describe('AC-M2-18 실제 출병 대상', () => {
  it.each([10000, 0])('수비 장수 없이 성벽 %i를 공격해도 점령 전 국가를 반환한다', (wall) => {
    const state = commandWorld();
    state.generals[2]!.crew = 0;
    state.generals[3]!.crew = 0;
    state.cities[2]!.wall = wall;
    const result = runCommand(
      state,
      { generalId: 1, tick: 100, unitSet: testUnits },
      'attack',
      { cityKey: 2 },
      rngFor('notification-wall', wall),
    );
    expect(result).not.toHaveProperty('code');
    if ('code' in result) throw Error('실제 공격이 필요합니다.');
    expect(result.reports).toEqual([]);
    expect(result.attackTarget).toEqual({ cityKey: 2, defendingNationId: 2 });
  });
  it('거부한 자기 도시 공격에는 실제 출병 사실이 없다', () => {
    const result = runCommand(
      commandWorld(),
      { generalId: 1, tick: 100, unitSet: testUnits },
      'attack',
      { cityKey: 1 },
      rngFor('notification-rejected', 1),
    );
    expect(result).toHaveProperty('code');
    expect(result).not.toHaveProperty('attackTarget');
  });
});

describe('T4-33 출병 추출 전 골든', () => {
  // main 5432ee83의 원 출병 구현에서 결과 전체와 RNG 다음값을 실측했다.
  // INT-32에서 필살, 전투계략, 전투 뒤 부상, 숙련, 사상자 기록이 상시 규칙이 되어 값을 다시 쟀다.
  // 같은 계산식을 쓰는지는 battle/adapters.test.ts가 simulateBattle과 직접 대조한다.
  const cases: [string, (state: WorldState) => void][] = [
    ['수비 둘과 성벽, 마지막 도시 멸망', () => {}],
    [
      '동률 수비의 ID 순서',
      (s) => {
        s.generals[3]!.crew = 20;
      },
    ],
    [
      '열 페이즈 뒤 양쪽 생존',
      (s) => {
        s.generals[2]!.crew = 10000;
        s.generals[3]!.crew = 0;
      },
    ],
    [
      '공격군 기아로 전투 전 사기 소진',
      (s) => {
        s.generals[1]!.rice = 0;
        s.generals[1]!.atmos = 20;
      },
    ],
    [
      '수비군 기아로 전투 전 사기 소진',
      (s) => {
        s.generals[2]!.rice = 0;
        Object.assign(s.generals[2]!, { atmos: 20, defenseThreshold: 20 });
      },
    ],
    [
      '병력 하나씩 동시 전멸',
      (s) => {
        s.generals[1]!.crew = 1;
        s.generals[2]!.crew = 1;
        s.generals[3]!.crew = 0;
      },
    ],
    [
      '양쪽 사기 동시 소진',
      (s) => {
        s.generals[1]!.atmos = 50;
        s.generals[2]!.crew = 10000;
        Object.assign(s.generals[2]!, { atmos: 50, defenseThreshold: 50 });
        s.generals[3]!.crew = 0;
      },
    ],
    [
      '수비 없는 성벽과 방어 보정',
      (s) => {
        s.generals[2]!.crew = 0;
        s.generals[3]!.crew = 0;
        s.cities[2]!.wall = 1000;
        s.cities[2]!.defence = 200;
        s.generals[1]!.crew = 2000;
      },
    ],
    [
      '병종 상성과 양국 기술',
      (s) => {
        s.generals[1]!.crew = 2000;
        s.generals[1]!.crewType = 1300;
        s.generals[2]!.crew = 2000;
        s.generals[2]!.crewType = 1200;
        s.generals[3]!.train = 0;
        s.nations[1]!.tech = 12000;
        s.nations[2]!.tech = 3000;
      },
    ],
    [
      '수비와 성벽이 없는 도시',
      (s) => {
        s.generals[2]!.crew = 0;
        s.generals[3]!.crew = 0;
        s.cities[2]!.wall = 0;
      },
    ],
    [
      '병종 누락 사전 거부',
      (s) => {
        s.generals[2]!.crewType = 9999;
      },
    ],
    [
      '교전 아닌 국가 거부',
      (s) => {
        s.diplomacies = [];
      },
    ],
    [
      '수도 함락과 같은 인구 도시 천도',
      (s) => {
        s.cities[3]!.nationId = 2;
        s.cities[4]!.nationId = 2;
      },
    ],
    [
      '훈련 미달과 미등장 수비 제외',
      (s) => {
        s.generals[2]!.train = 0;
        s.generals[3]!.activeFromYear = 200;
      },
    ],
  ];

  it('14개 출병의 전체 결과와 난수 소비를 보존한다', async () => {
    const actual = await Promise.all(
      cases.map(async ([name, setup]) => {
        const state = commandWorld();
        // 추가 명령 원장이 없는 기존 월드의 값이 그대로여야 한다.
        delete state.nationStrategy!.basic;
        setup(state);
        const before = structuredClone(state);
        const source = rngFor('t4-33-baseline', name);
        let calls = 0;
        const rng = {
          ...source,
          next: () => {
            calls++;
            return source.next();
          },
        };
        const result = runCommand(
          state,
          { generalId: 1, tick: 100, unitSet: testUnits },
          'attack',
          { cityKey: 2 },
          rng,
        );
        expect(state).toEqual(before);
        const legacyResult = structuredClone(result);
        if (!('code' in legacyResult)) {
          expect(legacyResult.attackTarget).toEqual({ cityKey: 2, defendingNationId: before.cities[2]!.nationId });
          delete legacyResult.attackTarget;
        } else expect(legacyResult).not.toHaveProperty('attackTarget');
        // 장수 상태에 나중에 더한 승리 수를 빼면 나머지는 추출 전과 같다.
        const legacyText = JSON.stringify(legacyResult).replace(/,"battleWins":\d+/g, '');
        return {
          name,
          sha256: Array.from(
            new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(legacyText))),
            (byte) => byte.toString(16).padStart(2, '0'),
          ).join(''),
          calls,
          next: source.next(),
        };
      }),
    );
    expect(actual).toMatchInlineSnapshot(`
      [
        {
          "calls": 17,
          "name": "수비 둘과 성벽, 마지막 도시 멸망",
          "next": 0.06934801442548633,
          "sha256": "9956fb0a4281607c45e4d79b730de2d07c6fe0cf403badb7ea20cba9bff17f4e",
        },
        {
          "calls": 16,
          "name": "동률 수비의 ID 순서",
          "next": 0.5359551303554326,
          "sha256": "fe18f11646a7138e7d0810f674cdf99118057ab4d1b3fa1ed09221e348c3528f",
        },
        {
          "calls": 44,
          "name": "열 페이즈 뒤 양쪽 생존",
          "next": 0.6556933370884508,
          "sha256": "04bdbfd9937cd1d92bd218f3cea45c3d572997c507daa36dba9a9f529c17afe6",
        },
        {
          "calls": 0,
          "name": "공격군 기아로 전투 전 사기 소진",
          "next": 0.3639177978038788,
          "sha256": "1d7eaf6766d579e3477dd7903e5424f6542c51750136c0b27fc2b8d601eab718",
        },
        {
          "calls": 10,
          "name": "수비군 기아로 전투 전 사기 소진",
          "next": 0.5914485696703196,
          "sha256": "1bf7b158ba33937ef263e9a04e113c1f4c2a494ca1adf2a29ef095562ce838d1",
        },
        {
          "calls": 6,
          "name": "병력 하나씩 동시 전멸",
          "next": 0.8988615649286658,
          "sha256": "676e62be18aa3c7c34e790a0382ea3340ba7052c1c71b55c0b0e666603f38ab9",
        },
        {
          "calls": 42,
          "name": "양쪽 사기 동시 소진",
          "next": 0.45420463383197784,
          "sha256": "66b8fa00e17aece48b59eb35ebcc49c52e6dd8683ff88a2ec9680d56cf1a8bf5",
        },
        {
          "calls": 33,
          "name": "수비 없는 성벽과 방어 보정",
          "next": 0.3084824567195028,
          "sha256": "17a8255071f4c95f32632e48ce88040f2ae59410516c4301daba3e19ae6ef827",
        },
        {
          "calls": 45,
          "name": "병종 상성과 양국 기술",
          "next": 0.041216986952349544,
          "sha256": "c8a1ff2a882348f7d1b9e93e7780ce3e25ff8f498acbed0fa7c8d791d81c7a95",
        },
        {
          "calls": 0,
          "name": "수비와 성벽이 없는 도시",
          "next": 0.1679761114064604,
          "sha256": "f7a5dc0c48cce5c88b8dda41de4e5d2320c6e02f25f8605130d06e686e23a76d",
        },
        {
          "calls": 0,
          "name": "병종 누락 사전 거부",
          "next": 0.349462800193578,
          "sha256": "02c9426b9a1209a1ecd84a14a3f173ff8f22017cc4f9d2badb4f3b3489d47a1f",
        },
        {
          "calls": 0,
          "name": "교전 아닌 국가 거부",
          "next": 0.4288955475203693,
          "sha256": "1e23bf26d06c365b5cf76e760b1bf98e26d80091a6dbae51d91a0a58e59f3a73",
        },
        {
          "calls": 16,
          "name": "수도 함락과 같은 인구 도시 천도",
          "next": 0.5480755644384772,
          "sha256": "cf00e9db3fca361a81e39bbf86706cb5170bc02ff97d40f55ac9e5fcf4cfe1a1",
        },
        {
          "calls": 4,
          "name": "훈련 미달과 미등장 수비 제외",
          "next": 0.828791378531605,
          "sha256": "475e3ff7a7216d37cc14191567dc5e9d85868f03f98c67460393d79aebcf4706",
        },
      ]
    `);
  });
});

describe('AC-M2-19 전투 전공', () => {
  const actor = { generalId: 1, tick: 100, unitSet: testUnits };
  const execute = (state: WorldState) => attack.execute(state, actor, { cityKey: 2 }, rngFor('battle-awards'));

  it('야전 상대마다 승리 1회, 도시 점령은 별도로 1회를 기록한다', () => {
    const state = commandWorld();
    const before = structuredClone(state);
    const result = execute(state);
    expect(result.battleAwards).toEqual([
      { generalId: 1, wins: 1, captures: 0 },
      { generalId: 1, wins: 1, captures: 0 },
      { generalId: 1, wins: 0, captures: 1 },
    ]);
    const after = applyEffects(state, result.effects);
    expect(after.cities[2]!.nationId).toBe(1);
    expect(after.generals[2]!.crew).toBe(0);
    expect(after.generals[3]!.crew).toBe(0);
    expect(after.generals[1]).not.toHaveProperty('wins');
    expect(after.generals[1]).not.toHaveProperty('captures');
    expect(state).toEqual(before);
  });

  it('공격군을 격파하면 수비 장수에게 승리를 기록한다', () => {
    const state = commandWorld();
    state.generals[1]!.crew = 20;
    state.generals[2]!.crew = 10000;
    const result = execute(state);
    expect(result.battleAwards).toEqual([{ generalId: 2, wins: 1, captures: 0 }]);
    const after = applyEffects(state, result.effects);
    expect(after.generals[1]!.crew).toBe(0);
    expect(after.cities[2]!.nationId).toBe(2);
  });

  it('수비군 병력이 남아도 사기가 소진되면 공격군 승리다', () => {
    const state = commandWorld();
    state.generals[2]!.crew = 10000;
    Object.assign(state.generals[2]!, { atmos: 20, defenseThreshold: 20 });
    state.generals[3]!.crew = 0;
    const result = execute(state);
    const after = applyEffects(state, result.effects);
    expect(after.generals[2]!.crew).toBeGreaterThan(0);
    expect(after.generals[2]!.atmos).toBe(0);
    expect(result.battleAwards).toContainEqual({ generalId: 1, wins: 1, captures: 0 });
  });

  it('양쪽이 살아서 교전을 마치면 승리를 기록하지 않는다', () => {
    const state = commandWorld();
    state.generals[2]!.crew = 10000;
    state.generals[3]!.crew = 0;
    const result = execute(state);
    const after = applyEffects(state, result.effects);
    for (const id of [1, 2]) {
      expect(after.generals[id]!.crew).toBeGreaterThan(0);
      expect(after.generals[id]!.atmos).toBeGreaterThan(0);
    }
    expect(result.battleAwards).toEqual([]);
  });

  it('양쪽 사기가 동시에 소진되면 승리를 기록하지 않는다', () => {
    const state = commandWorld();
    state.generals[1]!.atmos = 50;
    state.generals[2]!.crew = 10000;
    Object.assign(state.generals[2]!, { atmos: 50, defenseThreshold: 50 });
    state.generals[3]!.crew = 0;
    const result = execute(state);
    const after = applyEffects(state, result.effects);
    expect(after.generals[1]!.atmos).toBe(0);
    expect(after.generals[2]!.atmos).toBe(0);
    expect(result.battleAwards).toEqual([]);
  });

  it('양쪽 병력이 동시에 소진되면 승리를 기록하지 않는다', () => {
    const state = commandWorld();
    state.generals[1]!.crew = 1;
    state.generals[2]!.crew = 1;
    state.generals[3]!.crew = 0;
    const result = execute(state);
    const after = applyEffects(state, result.effects);
    expect(after.generals[1]!.crew).toBe(0);
    expect(after.generals[2]!.crew).toBe(0);
    expect(result.battleAwards).toEqual([]);
  });

  it.each([0, 10])('수비군 없이 성벽 %i인 도시를 점령하면 점령만 기록한다', (wall) => {
    const state = commandWorld();
    state.generals[2]!.crew = 0;
    state.generals[3]!.crew = 0;
    state.cities[2]!.wall = wall;
    const result = execute(state);
    expect(applyEffects(state, result.effects).cities[2]!.nationId).toBe(1);
    expect(result.battleAwards).toEqual([{ generalId: 1, wins: 0, captures: 1 }]);
  });

  it('무주공산 점령은 승리 없이 점령만 기록한다', () => {
    const state = commandWorld();
    state.cities[2]!.nationId = null;
    state.cities[2]!.wall = 0;
    state.diplomacies = [];
    const before = structuredClone(state);
    const result = runCommand(state, actor, 'attack', { cityKey: 2 }, rngFor('unowned-capture'));
    if ('code' in result) throw new Error(result.message);
    expect(result.battleAwards).toEqual([{ generalId: 1, wins: 0, captures: 1 }]);
    expect(applyEffects(state, result.effects).cities[2]!.nationId).toBe(1);
    expect(state).toEqual(before);
  });

  it('성벽 공격만 하다 패하면 승리와 점령을 기록하지 않는다', () => {
    const state = commandWorld();
    state.generals[1]!.crew = 20;
    state.generals[2]!.crew = 0;
    state.generals[3]!.crew = 0;
    state.cities[2]!.wall = 10000;
    const result = execute(state);
    expect(result.battleAwards).toEqual([]);
    expect(applyEffects(state, result.effects).cities[2]!.nationId).toBe(2);
  });

  it('검사를 통과하지 못한 출병은 전공을 내보내지 않는다', () => {
    const state = commandWorld();
    state.diplomacies = [];
    const before = structuredClone(state);
    const result = runCommand(state, actor, 'attack', { cityKey: 2 }, rngFor('rejected-battle'));
    expect(result).toMatchObject({ code: 'NOT_WAR' });
    expect(result).not.toHaveProperty('battleAwards');
    expect(state).toEqual(before);
  });
});
