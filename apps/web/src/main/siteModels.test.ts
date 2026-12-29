import { describe, expect, it } from 'vitest';
import { modelCandidates } from './siteModels';

const pick = (
  kind: Parameters<typeof modelCandidates>[0],
  level: number | undefined,
  drawn: ReadonlySet<string>,
  place?: Parameters<typeof modelCandidates>[2],
) => modelCandidates(kind, level, place).find((name) => drawn.has(name)) ?? null;

// INT-27 D-094: 거점 종류와 단계에 맞는 그림 고르기.
describe('modelCandidates', () => {
  const four = new Set(['capital', 'pass', 'camp', 'houses']);

  it('특은 수도 그림, 경·대는 전용 그림이 없으면 수도 그림으로 대신한다', () => {
    expect(pick('CITY', 8, four)).toBe('capital');
    expect(pick('CITY', 9, four)).toBe('capital');
    expect(pick('CITY', 9, new Set([...four, 'city-9']))).toBe('city-9');
    expect(pick('CITY', 7, four)).toBe('capital');
  });

  it('진(현성)은 민가, 이는 진영, 소·중은 민가, 관문은 관문 그림이다', () => {
    // D-096: 진은 큰 도시에 딸린 현성이라 마을 그림이다.
    expect(pick('CITY', 2, four)).toBe('houses');
    expect(pick('CITY', 4, four)).toBe('camp');
    expect(pick('CITY', 5, four)).toBe('houses');
    expect(pick('CITY', 6, new Set([...four, 'city-5']))).toBe('city-5');
    expect(pick('PASS', undefined, four)).toBe('pass');
  });

  it('이민족·동이는 종족·지역 그림, 중국 성은 지역 무리 그림을 먼저 고른다', () => {
    const drawn = new Set([...four, 'city-7', 'tribe-xianbei', 'east-okjeo-ye', 'yang-city-7']);
    expect(pick('CITY', 4, drawn, { name: '선비', region: 16 })).toBe('tribe-xianbei');
    expect(pick('CITY', 4, drawn, { name: '흉노', region: 16 })).toBe('camp');
    expect(pick('CITY', 5, drawn, { name: '읍루', region: 15 })).toBe('east-okjeo-ye');
    expect(pick('CITY', 7, drawn, { name: '오', region: 8 })).toBe('yang-city-7');
    expect(pick('CITY', 7, drawn, { name: '완', region: 7 })).toBe('city-7');
    expect(pick('CITY', 7, drawn, { name: '낙양', region: 1 })).toBe('city-7');
    // 동이 나라는 크기별 판을 먼저(없으면 작은 판, 마지막에 소 판).
    const wa = new Set(['east-wa', 'east-wa-6', 'houses']);
    expect(pick('CITY', 7, wa, { name: '야마타이국', region: 15 })).toBe('east-wa-6');
    expect(pick('CITY', 5, wa, { name: '노국', region: 15 })).toBe('east-wa');
    // 현 마을도 지역 그림을 먼저, 없으면 공통 마을 그림.
    expect(pick('CITY', 2, new Set(['houses', 'yang-houses']), { name: '송양', region: 8 })).toBe('yang-houses');
    expect(pick('CITY', 2, new Set(['houses', 'yang-houses']), { name: '의양', region: 2 })).toBe('houses');
    expect(pick('FIELD', undefined, new Set(['battlefield', 'camp']))).toBe('battlefield');
    expect(pick('CITY', 1, new Set(['water-fort', 'camp']))).toBe('water-fort');
  });

  it('후보가 하나도 없으면 null', () => {
    expect(pick('CITY', 8, new Set())).toBeNull();
  });
});
