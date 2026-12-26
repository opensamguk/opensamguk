// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NationView } from '../game/types';
import { NationExtras } from './NationInfo';

vi.mock('../game/queries', async (original) => ({
  ...(await original<typeof import('../game/queries')>()),
  useWorldSummary: () => ({ data: undefined }),
  useWorldMap: () => ({ data: { cities: [{ key: 3, name: '업' }], nations: [] } }),
}));

afterEach(cleanup);

const nation = (uprising: boolean) =>
  ({
    id: 3,
    name: '장수4',
    description: '',
    wandering: { sinceTick: 0, expiresTick: 240_000, uprising },
    generals: [],
  }) as unknown as NationView;

describe('방랑군 표시', () => {
  it('AC-INT-32-6 거병한 방랑군에는 건국 조건을 함께 알린다', () => {
    const view = render(<NationExtras worldId="w" nation={nation(true)} />);
    expect(screen.getByTestId('nation-wandering').textContent).toContain('건국 전 방랑군');
    expect(screen.getByText(/장수 2명이 모이면 군주가/)).toBeTruthy();
    view.rerender(<NationExtras worldId="w" nation={nation(false)} />);
    expect(screen.getByTestId('nation-wandering').textContent).toContain('방랑 중');
    expect(screen.queryByText(/장수 2명이 모이면/)).toBeNull();
  });
});
