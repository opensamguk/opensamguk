// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 성 화면이 단추마다 어느 성과 어느 병력을 보이는지만 본다. 안에 뜨는 판은 받은 값만 적는 대역이다.
const mocks = vi.hoisted(() => ({
  campaign: vi.fn(),
  search: { city: 9 as number | undefined },
  navigate: vi.fn(),
  hash: '',
  pathname: '/w/w',
}));
const stub = (name: string) => ({ [name]: () => null });
vi.mock('../advice/AdvicePanel', () => stub('AdvicePanel'));
vi.mock('../layout/AccountLinks', () => stub('AccountLinks'));
vi.mock('../main/GeneralInfo', () => stub('GeneralInfo'));
vi.mock('../main/MainRecords', () => stub('MainRecords'));
vi.mock('../main/NationInfo', () => stub('NationInfo'));
vi.mock('../main/WorldMap', () => ({ WorldMap: () => null, MapLegend: () => null }));
vi.mock('../main/SchematicMap', () => stub('SchematicMap'));
vi.mock('../sanction/SanctionNotice', () => stub('SanctionNotice'));
vi.mock('./StageMenu', () => stub('StageMenu'));
vi.mock('./StageNotices', () => stub('StageNotices'));
vi.mock('./WorldProgress', () => stub('WorldProgress'));
vi.mock('../personnel/CampaignPanel', () => stub('CampaignPanel'));
vi.mock('../personnel/RetinueOrdersPanel', () => stub('RetinueOrdersPanel'));
vi.mock('../policy/PolicyBar', () => stub('PolicyBar'));
vi.mock('./RealmPanel', () => stub('RealmPanel'));
vi.mock('./TurnPeek', () => stub('TurnPeek'));
vi.mock('./StageCards', () => stub('LogCard'));
vi.mock('./CastleWindow', () => stub('CastleWindow'));
vi.mock('./CityScene', () => ({ CityScene: () => null, CampScene: () => null }));
vi.mock('../main/CityInfo', () => ({ CityInfo: ({ cityKey }: { cityKey: number }) => <p>도시 판 {cityKey}</p> }));
vi.mock('../turns/TurnEditor', () => ({
  TurnEditor: ({ pickRequest, onPickHeld }: { pickRequest: { key: string } | null; onPickHeld: () => void }) => (
    <button type="button" onClick={onPickHeld}>
      편집기 {pickRequest?.key ?? '없음'}
    </button>
  ),
}));
vi.mock('../equipment/useEquipment', () => ({ useEquipment: () => ({}) }));
vi.mock('../messages/RealtimeStatusText', () => stub('RealtimeStatusText'));
vi.mock('../inbox/useInboxCount', () => ({ useInboxCount: () => 0 }));
vi.mock('../messages/authority', () => ({ useAuthority: () => ({ ready: false }) }));
vi.mock('../messages/merge', () => ({
  unreadBadges: () => ({ diplomacy: 0 }),
  unreadNote: () => '',
  unreadTotal: () => 0,
}));
vi.mock('../messages/queries', () => ({ useUnread: () => ({ data: undefined }) }));
vi.mock('../personnel/contract', () => ({ usePersonnelApi: () => ({}) }));
vi.mock('../game/countdown', () => ({
  formatRemaining: () => '1분',
  useTurnCountdown: () => ({ seconds: 60, waiting: false }),
}));
vi.mock('./stageSound', () => {
  const sound = { play: () => {}, muted: true, toggle: () => {} };
  return { useStageSound: () => sound };
});
const city = (key: number, name: string) => ({
  key,
  name,
  level: 5,
  kind: 'CITY',
  nationId: 1,
  x: key,
  y: key,
  links: [],
});
vi.mock('../game/queries', () => ({
  useWorldId: () => 'w',
  useWorldSummary: () => ({ data: undefined }),
  useWorldMap: () => ({ data: { cities: [city(7, '낙양'), city(9, '허창')], nations: [], generals: [] } }),
  useHome: () => ({
    isError: false,
    refetch: () => {},
    data: {
      general: {
        id: 1,
        name: '조조',
        portraitId: null,
        nationId: 1,
        cityKey: 7,
        leadership: 90,
        strength: 70,
        intel: 90,
        crew: 0,
        gold: 0,
        rice: 0,
        officerLevel: 12,
      },
      city: city(7, '낙양'),
      nation: null,
      land: null,
      turnsPreview: [],
      nextTurnAt: null,
    },
  }),
}));
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    governance: { get: { queryOptions: () => ({ queryKey: ['governance'], queryFn: async () => null }) } },
    campaign: { get: { queryOptions: () => ({ queryKey: ['campaign'], queryFn: mocks.campaign }) } },
  }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
  useLocation: () => ({ hash: mocks.hash, pathname: mocks.pathname }),
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}));
const { MapStage } = await import('./MapStage');

const person = (id: number, name: string, commanded: number | null) => ({
  id,
  name,
  portraitId: null,
  cityKey: 7,
  leadership: 50,
  strength: 50,
  intel: 50,
  commanded,
});
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  mocks.campaign.mockResolvedValue({
    actorId: 1,
    people: [person(1, '조조', 4200), person(2, '전위', 1500), person(3, '허저', null)],
    links: [
      { masterId: 1, personId: 2 },
      { masterId: 1, personId: 3 },
    ],
    // 남의 부곡까지 모두 받지 않으므로 여기서 병력을 더하지 않는다.
    units: [],
  });
});
afterEach(() => {
  cleanup();
  mocks.pathname = '/w/w';
  vi.unstubAllGlobals();
});
const show = (children: ReactNode = <h1>경매장</h1>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MapStage>{mocks.pathname === '/w/w' ? null : children}</MapStage>
    </QueryClientProvider>,
  );

describe('성 화면의 단추와 장수 목록', () => {
  it('내 병력과 휘하 병력은 서버가 센 지휘 병력이고, 모르는 병력을 0명으로 적지 않는다', async () => {
    show();
    const row = (name: string) =>
      screen.getByRole('button', { name: new RegExp(`^${name}에게 가기`) }).closest('li')!.textContent;
    await waitFor(() => expect(row('조조')).toContain('4,200'));
    expect(row('전위')).toContain('1,500');
    expect(row('허저')).toContain('—');
    expect(row('허저')).not.toContain('대기');
  });
  it('전에 지도에서 다른 도시를 골랐어도 성 화면의 도시 정보는 내 성을 보인다', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: '낙양: 도시 판 열기' }));
    expect(await screen.findByText('도시 판 7')).toBeTruthy();
    expect(screen.queryByText('도시 판 9')).toBeNull();
  });
  it('빠른 명령을 바로 저장하지 못하면 예턴 판을 연다', () => {
    show();
    const editor = screen.getByText(/^편집기/);
    expect(editor.closest('aside')).toHaveProperty('hidden', true);
    fireEvent.click(editor);
    expect(editor.closest('aside')).toHaveProperty('hidden', false);
  });
  it('전용 화면은 성 위의 창으로 뜨고 닫기 단추와 Esc로 성에 돌아간다', () => {
    mocks.pathname = '/w/w/auction';
    show();
    const page = screen.getByTestId('stage-page');
    expect(page.dataset.tone).toBe('fair');
    expect(page.textContent).toContain('경매장');
    mocks.navigate.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '창 닫기' }));
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mocks.navigate).toHaveBeenCalledTimes(2);
  });
  it('전용 화면의 글 쓰는 칸과 확인 상자에서 Esc를 눌러도 창이 바로 닫히지 않는다', () => {
    mocks.pathname = '/w/w/auction';
    show(
      <>
        <textarea aria-label="글" />
        <div role="dialog" aria-label="확인">
          <button type="button">아니요</button>
        </div>
      </>,
    );
    mocks.navigate.mockClear();
    const box = screen.getByRole('textbox', { name: '글' });
    box.focus();
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.keyDown(screen.getByRole('button', { name: '아니요' }), { key: 'Escape' });
    expect(mocks.navigate).not.toHaveBeenCalled();
    const page = screen.getByTestId('stage-page');
    expect(document.activeElement).toBe(page);
    fireEvent.keyDown(page, { key: 'Escape' });
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
  });
});
