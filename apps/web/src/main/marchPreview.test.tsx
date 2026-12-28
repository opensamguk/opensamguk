// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { PublicGeography } from '@opensamguk/shared';
import { afterEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type { WorldMap as WorldMapType } from './WorldMap';

const seen = vi.fn();
vi.mock('../map3d/Map3D', () => ({ default: (props: object) => (seen(props), (<p>3D 지도</p>)) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('가운데로 볼 거점만 주면 행군을 그리지 않고, 출발 거점을 줄 때만 그린다', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ getExtension: () => null } as never);
  const { WorldMap } = await import('./WorldMap');
  const map = { basemap: { source: 'seed' }, nodes: [], routes: [] } as unknown as PublicGeography;
  const props: ComponentProps<typeof WorldMapType> = {
    cities: [],
    nations: [],
    operationalMap: map,
    stage: true,
    focusKey: 3,
    selectedKey: 5,
  };
  const { rerender } = render(<WorldMap {...props} />);
  await screen.findByText('3D 지도');
  expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ focusKey: 3, marchFrom: null }));
  rerender(<WorldMap {...props} marchFrom={3} />);
  expect(seen).toHaveBeenLastCalledWith(expect.objectContaining({ marchFrom: 3 }));
});
