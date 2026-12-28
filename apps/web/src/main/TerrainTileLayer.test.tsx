// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TerrainPalette } from './terrainTiles';
import { useTerrainGrid } from './TerrainTileLayer';

afterEach(() => vi.unstubAllGlobals());

it('땅 모양 그림을 받지 못하면 다음에 지도를 열 때 다시 받는다', async () => {
  const asked: string[] = [];
  class BrokenImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    crossOrigin = '';
    set src(url: string) {
      asked.push(url);
      queueMicrotask(() => this.onerror?.());
    }
  }
  vi.stubGlobal('Image', BrokenImage);
  const open = () => renderHook(() => useTerrainGrid('https://example.test/ground.png', colors));
  const colors = {} as TerrainPalette;
  const first = open();
  await waitFor(() => expect(asked).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve));
  expect(first.result.current).toBeNull();
  first.unmount();
  open();
  await waitFor(() => expect(asked).toHaveLength(2));
});
