import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { OFFICER_MIN_LEVEL } from '../operations/contract';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}));

const { StageMenu } = await import('./StageMenu');
const menu = (officerLevel: number) =>
  renderToStaticMarkup(<StageMenu worldId="w" nationId={1} cityKey={1} officerLevel={officerLevel} />);

describe('전체 메뉴의 화면 목록', () => {
  it('감찰은 직책자에게만 보인다', () => {
    expect(menu(OFFICER_MIN_LEVEL)).toContain('감찰');
    expect(menu(OFFICER_MIN_LEVEL - 1)).not.toContain('감찰');
    expect(menu(OFFICER_MIN_LEVEL - 1)).toContain('작전');
  });
});
