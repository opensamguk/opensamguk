import { describe, expect, it } from 'vitest';
import { TICKS_PER_MONTH } from '../clock/constants';
import { seasonHeritageAwards } from './awards';
import { heritageBenefitCosts, heritagePurchase } from './benefits';
import { heritageBirthCosts } from './birth';
import { HERITAGE_V1 } from './constants';
import { creationHeritageRecord } from './creation';
import { heritageSpecialtyCost, heritageSpecialtyPurchase, heritageSpecialtyResetCost } from './specialty';

// 한 기수에서 받을 수 있는 최대 획득이다. 36개월 활동과 통일 국가 소속을 모두 채운다.
function bestSeason() {
  const [award] = seasonHeritageAwards({
    reason: 'UNIFIED',
    winnerNationId: 1,
    generals: [{ userId: 'account-a', nationId: 1 }],
    endedSequence: 36,
    activity: Array.from({ length: 36 }, (_, month) => ({
      userId: 'account-a',
      kind: 'turns.set',
      status: 'APPLIED',
      sequence: month + 1,
      tick: month * TICKS_PER_MONTH,
      result: { ok: true },
    })),
  });
  return award!.total;
}

describe('AC-INT-32-5 유산 포인트 단위', () => {
  it('비용은 devsam core2026의 값과 같다', () => {
    expect(heritageBenefitCosts).toEqual([0, 200, 600, 1200, 2000, 3000]);
    expect(heritageBirthCosts).toEqual({ cityKey: 1000, turnZone: 2500, specialty: 6000 });
    expect(heritageSpecialtyCost).toBe(4000);
    expect([0, 1, 2, 3, 4, 5].map(heritageSpecialtyResetCost)).toEqual([1000, 1000, 2000, 3000, 5000, 8000]);
    expect(HERITAGE_V1.statCost).toBe(1000);
  });

  it('한 기수에 5점 어치를 번 계정은 특기를 예약하고 남은 포인트로 시작 도시를 고를 수 있다', () => {
    let balance = bestSeason();
    expect(balance).toBe(5000);

    const specialty = heritageSpecialtyPurchase({ special: null }, { action: 'reserve', specialty: '필살' }, true);
    expect(specialty!.cost).toBeLessThanOrEqual(balance);
    balance -= specialty!.cost;

    const city = creationHeritageRecord(undefined, { cityKey: 7 });
    expect(city).toEqual({ version: 2, birth: { cityKey: 7 }, cost: 1000 });
    expect(city!.cost).toBeLessThanOrEqual(balance);
    expect(balance - city!.cost).toBe(0);
  });

  it('같은 5,000포인트로 혜택 한 가지를 끝 단계까지 사거나 능력치를 5 올릴 수 있다', () => {
    const balance = bestSeason();
    expect(heritagePurchase(undefined, { benefit: 'critical', level: 5 })!.cost).toBe(3000);
    expect(creationHeritageRecord({ leadership: 3, intel: 2 })!.cost).toBe(balance);
  });
});
