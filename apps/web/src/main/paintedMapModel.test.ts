import { describe, expect, it } from 'vitest';
import { isPaintedMap, placeSites, roadPath, sitePixels, tintLands, type PlaceInput } from './paintedMapModel';

const entry = (id: string, x: number, level: number, extra: Partial<PlaceInput> = {}) =>
  ({
    site: { id, name: id, kind: 'CITY', position: { x, y: 100 } },
    level,
    region: 1,
    plate: '허',
    pinned: false,
    capital: false,
    ...extra,
  }) as PlaceInput;

describe('그림 지도의 자리 계산 (D-124)', () => {
  it('후삼국지11 땅으로 만든 지도만 그림 지도로 그린다', () => {
    expect(isPaintedMap({ basemap: { source: 'hsg11-terrain' } } as never)).toBe(true);
    expect(isPaintedMap({ basemap: { source: 'natural-earth' } } as never)).toBe(false);
  });

  it('겹치는 두 곳에서는 큰 도시가 자리를 지키고 작은 곳은 점이 된다', () => {
    const placed = placeSites([entry('small', 101, 5), entry('large', 100, 9)], 2);
    expect(placed.get('large')!.size).toBeGreaterThan(0);
    expect(placed.get('large')!.font).toBeGreaterThan(0);
    expect(placed.get('small')!.size).toBe(0);
    expect(placed.get('small')!.font).toBe(0);
  });

  it('고른 거점은 큰 도시 옆에서도 그림과 이름이 남는다', () => {
    const placed = placeSites([entry('small', 101, 5, { pinned: true }), entry('large', 100, 9)], 2);
    expect(placed.get('small')!.size).toBeGreaterThanOrEqual(22);
    expect(placed.get('small')!.font).toBeGreaterThan(0);
  });

  it('넣은 순서가 달라도 자리가 같다', () => {
    const rows = [entry('a', 100, 6), entry('b', 108, 6), entry('c', 116, 7)];
    expect(placeSites([...rows].reverse(), 2)).toEqual(placeSites(rows, 2));
  });

  it('확대할수록 성 그림이 커지고 배율이 없으면 아무것도 놓지 않는다', () => {
    expect(sitePixels('CITY', 8, 5)).toBeGreaterThan(sitePixels('CITY', 8, 1));
    expect(sitePixels('CITY', 5, 0.7)).toBeGreaterThan(0);
    expect(sitePixels('CITY', 1, 0.7)).toBe(0);
    expect(placeSites([entry('a', 100, 6)], 0).size).toBe(0);
  });

  it('길은 처음과 끝 점을 지나고 점이 하나면 그리지 않는다', () => {
    const path = roadPath([
      [0, 0],
      [5, 5],
      [10, 0],
    ]);
    expect(path).toBe('M0 0Q5 5 7.5 2.5L10 0');
    expect(roadPath([[1, 1]])).toBe('');
  });

  it('나라 땅에만 색을 입히고 국경을 더 진하게 칠한다', () => {
    // 한 줄 12칸. 왼쪽은 거점 1, 오른쪽은 거점 2, 마지막 칸은 바다다.
    const lands = new Uint8ClampedArray(12 * 4);
    for (let x = 0; x < 11; x++) lands.set([0, x < 6 ? 1 : 2, 255, 255], x * 4);
    const red = [200, 10, 10] as const;
    const out = tintLands(lands, 12, 1, new Map([[1, 7]]), new Map([[7, red]]));
    expect([...out.slice(0, 3)]).toEqual([...red]);
    expect(out[5 * 4 + 3]).toBe(240);
    expect(out[0 * 4 + 3]).toBe(66);
    expect(out[8 * 4 + 3]).toBe(0);
    expect(out[11 * 4 + 3]).toBe(0);
  });
});
