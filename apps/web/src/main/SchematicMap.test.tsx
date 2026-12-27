// @vitest-environment jsdom
import type { PublicGeography } from '@opensamguk/shared';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SchematicMap, type SchematicCity } from './SchematicMap';

afterEach(cleanup);

it('내 성 둘레만 보이는 축소 지도는 틀 밖 거점을 단추로 두지 않는다', () => {
  const city = (key: number, x: number): SchematicCity => ({
    key,
    name: `도시${key}`,
    level: 6,
    x,
    y: 100,
    nationId: 1,
    links: [],
  });
  const geography = {
    basemap: { source: 'hsg11-terrain' },
    canvas: { width: 1400, height: 1000 },
    nodes: [],
    routes: [],
  } as unknown as PublicGeography;
  const props = {
    cities: [city(1, 100), city(2, 130), city(3, 160), city(4, 190), city(5, 900)],
    nations: [{ id: 1, name: '위', color: '#000080' }],
    candidates: null,
    value: null,
    here: 1,
    onPick: vi.fn(),
    label: '축소 지도',
    geography,
  };
  const { rerender } = render(<SchematicMap {...props} compact />);
  const names = () => screen.getAllByRole('button', { name: /^도시/ }).map((node) => node.getAttribute('aria-label'));
  expect(names()).toEqual(['도시1', '도시2', '도시3', '도시4']);
  // 전체를 보이는 큰 지도에는 모두 있다.
  rerender(<SchematicMap {...props} />);
  expect(names()).toContain('도시5');
});
