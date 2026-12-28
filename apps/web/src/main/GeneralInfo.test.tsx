// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EquipmentRead } from '../equipment/useEquipment';
import type { Home, WorldSummary } from '../game/types';
import { displayedAge, GeneralInfo } from './GeneralInfo';

// 장수 정보 칸의 나이가 가문 칸과 같은 연도 기준인지 본다 (T4-95, AC-P2-32).
// 해가 바뀐 1월에는 저장 나이가 월말 정산 전이라 한 살 적다. 인물·수치는 시험 값이다.
const mocks = vi.hoisted(() => ({
  summary: undefined as unknown,
  ranking: { top: [], me: null, at: null } as unknown,
  rules: { unitSet: { crewTypes: [] } } as unknown,
  benefits: (async () => ({ enabled: false })) as () => Promise<unknown>,
}));
vi.mock('../trpc', () => ({
  useTRPC: () => ({
    world: { summary: { queryOptions: () => ({ queryKey: ['summary'], queryFn: async () => mocks.summary }) } },
    ranking: {
      generals: { queryOptions: () => ({ queryKey: ['ranking'], queryFn: async () => mocks.ranking }) },
    },
    heritage: {
      benefits: { queryOptions: () => ({ queryKey: ['benefits'], queryFn: () => mocks.benefits() }) },
    },
    resources: {
      worldRules: { queryOptions: () => ({ queryKey: ['rules'], queryFn: async () => mocks.rules }) },
    },
  }),
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock('../lineage/LineagePanel', () => ({ LineagePanel: () => null }));
vi.mock('../relations/RelationList', () => ({ RelationList: () => null }));
vi.mock('../portrait/Portrait', () => ({ Portrait: () => null }));

afterEach(cleanup);

const summary = (year: number, month: number) =>
  ({
    status: 'RUNNING',
    startYear: 190,
    gameDate: { year, month },
  }) as unknown as WorldSummary;
// 191년에 태어난 자녀. 저장 나이는 아직 191년 값(0)이다.
const heir = { age: 0, birthYear: 191 };

describe('displayedAge', () => {
  it('192년 1월에 현재 연도 - 출생 연도(1세)를 보인다', () => {
    expect(displayedAge(heir, summary(192, 1))).toBe(1);
  });

  it('해가 바뀌기 전(191년 12월)에는 저장 나이와 같다', () => {
    expect(displayedAge(heir, summary(191, 12))).toBe(0);
  });

  it('요약을 아직 받지 못했으면 저장 나이를 쓴다', () => {
    expect(displayedAge(heir, undefined)).toBe(0);
  });
});

const home = {
  general: {
    id: 11,
    name: '후계',
    nationId: null,
    portraitId: null,
    cityKey: 7,
    leadership: 50,
    strength: 50,
    intel: 50,
    officerLevel: 0,
    personality: null,
    special: null,
    crewType: 1,
    injury: 0,
    gold: 0,
    rice: 0,
    crew: 0,
    train: 0,
    atmos: 0,
    experience: 0,
    dedication: 0,
    policy: { key: 'none', name: '없음' },
    ...heir,
  },
  nextTurnAt: null,
} as unknown as Home;

function ageCell() {
  return screen.getByText('나이').nextElementSibling?.textContent;
}

function renderCard(equipment?: EquipmentRead, currentHome = home) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GeneralInfo
        worldId="world-one"
        home={currentHome}
        cityName="낙양"
        nation={undefined}
        onSelectCity={() => {}}
        equipment={equipment}
      />
    </QueryClientProvider>,
  );
  return client;
}

it('장수 카드에 수비 참여 병력과 다음 봉급을 표시한다', () => {
  renderCard(undefined, {
    ...home,
    general: {
      ...home.general,
      defense: {
        participating: true,
        troops: 1234,
        minimumTraining: 20,
        minimumMorale: 20,
        stance: { enabled: true, options: [90, 80, 60, 40, 999], editable: true, pendingThreshold: null },
      },
      salaryEstimate: { gold: 500, rice: 800 },
    },
  });
  expect(screen.getByText('참전 1,234명')).toBeTruthy();
  expect(screen.getByText('금 500, 쌀 800')).toBeTruthy();
});

// 장비 조회가 실패해도 기본 능력치는 그대로 보이고, 공통 오류 칸의 다시 시도로 같은 조회만 다시 받는다 (AC-P2-34).
describe('장수 정보 칸 장비 상태', () => {
  it('실패는 공통 오류 칸과 다시 시도 단추로 보인다', () => {
    mocks.summary = summary(192, 1);
    const retry = vi.fn();
    renderCard({ kind: 'error', retry });
    const alert = screen.getByRole('alert');
    expect(alert.getAttribute('data-state')).toBe('error');
    expect(alert.textContent).toContain('장비 정보를 불러오지 못했습니다.');
    expect(screen.getByText('무력').nextElementSibling?.textContent).toBe('50');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('불러오는 중은 공통 불러오는 중 줄로 보인다', () => {
    mocks.summary = summary(192, 1);
    renderCard({ kind: 'loading' });
    const status = screen.getByRole('status');
    expect(status.getAttribute('data-state')).toBe('loading');
    expect(status.textContent).toContain('장비 합산값을 불러오는 중입니다.');
  });
});

it('AC-INT-32-6 유산 혜택을 못 불러오면 까닭과 다시 시도 단추를 보이고, 꺼진 월드면 감춘다', async () => {
  mocks.summary = summary(192, 1);
  const refuse = new TRPCClientError('유산 기록을 읽지 못했습니다.', {
    result: { error: { data: { code: 'NOT_FOUND' } } } as never,
  });
  mocks.benefits = async () => Promise.reject(refuse);
  renderCard();
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('유산 혜택을 불러오지 못했습니다. 유산 기록을 읽지 못했습니다.');
  mocks.benefits = async () => ({ enabled: false });
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});

describe('장수 정보 칸 나이', () => {
  it('192년 1월에는 가문 칸과 같은 1세를 보인다', async () => {
    mocks.summary = summary(192, 1);
    renderCard();
    await waitFor(() => expect(ageCell()).toBe('1세'));
  });
});

// 원작 장수 카드의 병종·성격·특기·승리 (INT-25). 값은 home.get·resources.worldRules·ranking.generals 응답 모양의 시험 값이다.
describe('장수 정보 칸 원작 정보', () => {
  const cell = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;

  it('병력은 부곡별 현황으로 보낸다', async () => {
    mocks.summary = summary(192, 1);
    renderCard();
    expect(cell('병력, 훈련, 사기')?.textContent).toBe('부곡별 현황 참조');
    expect(screen.queryByText('병종', { selector: 'dt' })).toBeNull();
  });

  it('성격·특기가 없으면 —로 쓰고 승리·점령은 순위 응답의 내 줄을 쓴다', async () => {
    mocks.summary = summary(192, 1);
    mocks.ranking = {
      top: [],
      me: { generalId: 11, wins: 3, captures: 2 },
      at: { tick: 0, year: 191, month: 12 },
    };
    renderCard();
    expect(cell('성격')?.textContent).toBe('—');
    expect(cell('특기')?.textContent).toBe('—');
    await waitFor(() => expect(cell('전공')?.textContent).toBe('승리 3, 점령 2'));
    expect(cell('전공')?.parentElement?.getAttribute('title')).toBe('191년 12월 정산 기준');
  });

  it('내정 특기와 전투 특기를 함께 적는다', () => {
    mocks.summary = summary(192, 1);
    renderCard(undefined, {
      ...home,
      general: {
        ...home.general,
        domesticSpecialty: { name: '경작', commands: ['farm'], score: 1.1, cost: 1, successBonus: 0.1 },
        combatSpecialty: { key: 'charge', name: '돌격', description: '공격을 돕습니다.' },
      },
    } as unknown as Home);
    expect(cell('특기')?.textContent).toBe('경작, 돌격');
  });
});
