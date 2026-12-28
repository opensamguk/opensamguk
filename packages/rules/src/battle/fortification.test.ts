// 실제 병종표의 공성 계수를 시험에서 읽는다. 게임 규칙은 파일을 읽지 않는다.
// eslint-disable-next-line no-restricted-imports
import { readFileSync } from 'node:fs';
import { rngFor } from '@opensamguk/shared';
import { describe, expect, it } from 'vitest';
import { TICKS_PER_MONTH } from '../clock/constants';
import { unitSetSchema } from '../world/resources';
import { fortificationPower, fortificationTrain, simulateBattle, type BattleInput } from './simulate';

const unitSet = unitSetSchema.parse(
  JSON.parse(readFileSync(new URL('../../../../resources/unitset/expanded.json', import.meta.url), 'utf8')),
);
const input = (change: Partial<BattleInput> = {}): BattleInput => ({
  attacker: { crew: 2000, crewType: 1100, train: 90, atmos: 90 },
  defender: { crew: 5000, crewType: 1000, train: 60, atmos: 70 },
  attackerTech: 0,
  defenderTech: 0,
  defence: 5000,
  siege: true,
  defenderIsStructure: true,
  coefMode: 'multiply',
  unitSet,
  ...change,
});
const exchange = (change?: Partial<BattleInput>) => {
  const start = input(change),
    result = simulateBattle(start, rngFor('fortification'));
  return {
    wall: start.defender.crew - result.defender.crew,
    crew: start.attacker.crew - result.attacker.crew,
  };
};

describe('AC-INT-31-1 성문과 성벽 피해식', () => {
  it('원작처럼 수비와 성벽을 500으로 나눠 200을 더한 값만 공격과 방어에 쓴다', () => {
    expect(fortificationPower(0, 0)).toBe(200);
    expect(fortificationPower(5000, 5000)).toBe(300);
    expect(fortificationPower(1000, 0) - fortificationPower(0, 0)).toBe(2);
    expect(fortificationPower(0, 1000) - fortificationPower(0, 0)).toBe(18);
  });
  it('수비 5000인 큰 성도 보병 2000이 한 번 붙으면 눈에 띄게 깎인다', () => {
    // 예전 식은 방어 100에 수비 5000을 그대로 더해 5000 가운데 20도 깎지 못했다.
    expect(exchange().wall).toBeGreaterThan(300);
  });
  it('수비 수치가 높으면 덜 깎이지만 수십 배로 벌어지지는 않는다', () => {
    const weak = exchange({ defence: 0 }).wall,
      strong = exchange({ defence: 10000 }).wall;
    expect(strong).toBeLessThan(weak);
    expect(strong).toBeGreaterThan(weak * 0.8);
  });
  it('충차는 보병보다 성벽을 두 배 넘게 깎는다', () => {
    const ram = exchange({ attacker: { crew: 2000, crewType: 1501, train: 90, atmos: 90 } });
    expect(ram.wall).toBeGreaterThan(exchange().wall * 2);
  });
  it('기술, 사기, 성벽 훈련이 피해를 바꾼다', () => {
    const base = exchange();
    expect(exchange({ attackerTech: 3000 }).wall).toBeGreaterThan(base.wall);
    expect(exchange({ attacker: { crew: 2000, crewType: 1100, train: 90, atmos: 60 } }).wall).toBeLessThan(base.wall);
    expect(exchange({ defender: { crew: 5000, crewType: 1000, train: 110, atmos: 70 } }).wall).toBeLessThan(base.wall);
    expect(exchange({ attacker: { crew: 2000, crewType: 1100, train: 45, atmos: 90 } }).crew).toBeGreaterThan(
      base.crew,
    );
  });
  it('성벽의 훈련은 첫해 60에서 해마다 1씩 올라 110에서 멈춘다', () => {
    const year = 12 * TICKS_PER_MONTH;
    expect(fortificationTrain(0)).toBe(60);
    expect(fortificationTrain(year * 10)).toBe(69);
    expect(fortificationTrain(year * 200)).toBe(110);
  });
});
