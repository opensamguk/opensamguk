// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { CommandInfo } from './CommandPicker';
import type { Check, TurnList, TurnSourceFactory } from './source';

// 성 화면의 빠른 명령(편집기 밖에서 고른 명령)이 어느 칸에 들어가는지 본다.
const missing = () => Object.assign(new Error('NOT_FOUND'), { data: { code: 'NOT_FOUND' } });
const answers: Record<string, unknown> = { 'auth.me': { user: { id: 'u1' } } };
function proxy(path: string[]): unknown {
  return new Proxy(() => {}, {
    get: (_target, key) => (typeof key === 'string' ? proxy([...path, key]) : undefined),
    apply: () => {
      const name = path.slice(0, -1).join('.');
      if (path.at(-1) !== 'queryOptions') return [name];
      return {
        queryKey: [name],
        queryFn: async () => {
          if (name in answers) return answers[name];
          throw missing();
        },
      };
    },
  });
}
const trpc = proxy([]);
vi.mock('../trpc', () => ({ trpc: proxy([]), useTRPC: () => trpc, useTRPCClient: () => proxy([]) }));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
  useNavigate: () => () => {},
  useRouterState: () => '/',
  useParams: () => ({ worldId: 'w1' }),
}));
const { TurnEditor } = await import('./TurnEditor');

const rest = { commandKey: 'rest', args: {}, name: '휴식', explicit: false };
const farm = { commandKey: 'farm', args: {}, name: '농지 개간', explicit: true };
const commands: CommandInfo[] = [
  { key: 'farm', name: '농지 개간', category: 'domestic', argsSchema: { type: 'object', properties: {} } },
  { key: 'market', name: '상업 투자', category: 'domestic', argsSchema: { type: 'object', properties: {} } },
];
const save = vi.fn();
/** 저장 요청에 줄 답. 비우면 받아들인다. */
let answer: (() => Promise<unknown>) | null = null;
const source =
  (slots: (typeof rest)[]): TurnSourceFactory =>
  ({ userId, worldId }) => ({
    slotCount: slots.length,
    storageKey: `quick:${userId}:${worldId}`,
    gridLabel: '예턴',
    list: { queryKey: ['list'], queryFn: async () => ({ revision: 1, slots }), select: (d) => d as TurnList },
    writeList: () => undefined,
    save: async (...input: unknown[]) => {
      save(...input);
      if (answer) return (await answer()) as never;
      return { ok: true as const, revision: 2, slots };
    },
    commands: { queryKey: ['commands'], queryFn: async () => commands, select: (d) => d as CommandInfo[] },
    precheck: (turn) => ({
      queryKey: ['pre', turn.commandKey],
      queryFn: async () => ({ ok: true }),
      select: (d) => d as Check,
    }),
    precheckRoot: ['pre'],
    timed: false,
    readOnly: null,
  });
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
  save.mockClear();
  answer = null;
});
async function open(slots: (typeof rest)[], collapsed = false, outside = false) {
  // 명령 띠가 편집기 밖에 있는 성 화면.
  const band = outside ? document.body.appendChild(document.createElement('div')) : undefined;
  const held = vi.fn();
  const factory = source(slots);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  type Pick = { key: string; seq: number } | null;
  // 성 화면처럼, 편집기가 판을 열어 달라고 하면 감춘 칸 목록을 편다.
  const Stage = ({ pick, hidden }: { pick: Pick; hidden: boolean }) => {
    const [opened, setOpened] = useState(false);
    return (
      <TurnEditor
        worldId="w1"
        selectedCityKey={null}
        source={factory}
        pickRequest={pick}
        onPickHeld={() => {
          held();
          setOpened(true);
        }}
        collapsed={hidden && !opened}
        pickerTarget={band}
      />
    );
  };
  const page = (pick: Pick, hidden = false) => (
    <QueryClientProvider client={client}>
      <Stage pick={pick} hidden={hidden} />
    </QueryClientProvider>
  );
  const view = render(page(null, collapsed));
  await waitFor(() => expect(document.querySelector('tr[data-slot="1"]')).not.toBeNull());
  return {
    held,
    pick: (key: string, seq: number, hidden = false) => act(async () => view.rerender(page({ key, seq }, hidden))),
    hide: () => act(async () => view.rerender(page(null, true))),
    show: () => act(async () => view.rerender(page(null))),
  };
}
/** 저장 요청에 실린 칸의 명령. */
const sent = () => JSON.stringify(save.mock.calls);
const row = (slot: number) => document.querySelector(`tr[data-slot="${slot}"]`)!.textContent;

it('빠른 명령은 전에 고른 칸들을 덮어쓰지 않고 비어 있는 첫 칸 하나에만 넣는다', async () => {
  const { held, pick } = await open([farm, rest, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(document.querySelector('tr[data-slot="4"]')!, { ctrlKey: true });
  await pick('market', 1);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(sent().match(/market/g)).toHaveLength(1);
  expect(screen.getByTestId('selection').textContent).toBe('선택: 2번 칸');
  expect(held).not.toHaveBeenCalled();
});

it('비어 있는 칸이 없으면 넣지 않고 판을 열어 칸을 고르게 한다', async () => {
  const { held, pick } = await open([farm, farm]);
  await pick('market', 1);
  expect(held).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('quick-note').textContent).toContain('비어 있는 칸이 없습니다');
  expect(save).not.toHaveBeenCalled();
});

it.each(['저장', '편집 취소'])('저장하지 않은 편집이 있으면 넣은 칸을 알리고 %s 뒤에는 안내를 지운다', async (then) => {
  const { held, pick } = await open([farm, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(screen.getByRole('button', { name: '밀기' }));
  await screen.findByRole('button', { name: '편집 취소' });
  await pick('market', 1);
  await waitFor(() => expect(screen.getByTestId('quick-note').textContent).toContain('1번 칸에 넣었습니다'));
  expect(row(1)).toContain('상업 투자');
  expect(held).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: then }));
  await waitFor(() => expect(screen.queryByTestId('quick-note')).toBeNull());
});

/** 명령 띠에서 묶음을 펴고 상업 투자를 누른다. */
const press = async () => {
  if (!screen.queryByRole('button', { name: '상업 투자' }))
    fireEvent.click(within(screen.getByRole('group', { name: '명령 분류' })).getAllByRole('button')[0]!);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '상업 투자' })));
};

it('예턴 창이 열려 있어도 저장하지 않은 편집이 있으면 띠에서 누른 명령을 편집에만 더한다', async () => {
  await open([farm, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(screen.getByRole('button', { name: '고른 칸 비우기' }));
  await screen.findByRole('button', { name: '편집 취소' });
  fireEvent.click(screen.getByRole('button', { name: '선택 해제' }));
  fireEvent.click(document.querySelector('tr[data-slot="3"]')!);
  await press();
  expect(row(3)).toContain('상업 투자');
  expect(save).not.toHaveBeenCalled();
  // 저장 단추를 눌러야 비운 칸과 함께 저장된다.
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0]![0].slots.map((slot: { commandKey: string } | null) => slot?.commandKey)).toEqual([
    undefined,
    undefined,
    'market',
  ]);
});

it('칸 목록을 감추면 띠에서 누른 명령도 비어 있는 첫 칸 하나에만 넣는다', async () => {
  const { held, hide } = await open([farm, rest, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(document.querySelector('tr[data-slot="4"]')!, { ctrlKey: true });
  await hide();
  await press();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(sent().match(/market/g)).toHaveLength(1);
  // 직접 고른 칸은 그대로 두고 비어 있는 2번 칸에 넣는다.
  expect(save.mock.calls[0]![0].slots[1].commandKey).toBe('market');
  expect(screen.getByTestId('selection').textContent).toBe('선택: 1, 4번 칸');
  expect(held).not.toHaveBeenCalled();
});

it('칸 목록을 감춘 채 빈 칸이 없으면 띠에서 눌러도 넣지 않고 판을 연다', async () => {
  const { held } = await open([farm, farm], true);
  await press();
  expect(held).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('quick-note').textContent).toContain('비어 있는 칸이 없습니다');
  expect(save).not.toHaveBeenCalled();
});

it('AC-INT-32-6 감춘 채 누른 명령의 저장이 거절되면 판을 열고 까닭으로 초점을 옮긴다', async () => {
  answer = () => Promise.reject(Object.assign(new Error('접수를 닫았습니다.'), { data: { code: 'FORBIDDEN' } }));
  const { held, pick } = await open([farm, rest, rest], true);
  await pick('market', 1, true);
  await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
  const failure = screen.getByTestId('save-failure');
  await waitFor(() => expect(document.activeElement).toBe(failure));
  expect(failure.querySelector('[role="alert"]')).not.toBeNull();
});

it('AC-INT-32-6 감춘 채 누른 명령이 다른 곳의 저장과 부딪히면 판을 열고 고를 단추로 초점을 옮긴다', async () => {
  answer = async () => ({ ok: false, revision: 9, slots: [farm, farm, rest] });
  const { held } = await open([farm, rest, rest], true);
  await press();
  await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
  const failure = screen.getByTestId('save-failure');
  await waitFor(() => expect(document.activeElement).toBe(failure));
  expect(within(failure).getByRole('button', { name: '내 편집 다시 적용' })).toBeTruthy();
});

it('칸 목록을 감췄다 다시 펴도 직접 고른 칸이 남고 다른 칸이 끼지 않는다', async () => {
  const { hide, show } = await open([farm, rest, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="4"]')!);
  await hide();
  expect(screen.getByTestId('selection').textContent).toBe('선택: 4번 칸');
  await show();
  expect(screen.getByTestId('selection').textContent).toBe('선택: 4번 칸');
});

it('AC-INT-32-6 선택을 풀면 명령 띠는 빈 첫 칸을 쓰지만 표에는 고른 칸이 없고 비우기와 반복이 막힌다', async () => {
  await open([rest, farm, rest], false, true);
  fireEvent.click(document.querySelector('tr[data-slot="2"]')!);
  fireEvent.click(screen.getByRole('button', { name: '선택 해제' }));
  expect(screen.getByTestId('selection').textContent).toBe('선택: 없음');
  expect(document.querySelectorAll('tr[aria-selected="true"]')).toHaveLength(0);
  expect(screen.getByText('명령은 1번 칸에 들어갑니다.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '고른 구간 반복' })).toBeNull();
  expect(screen.queryByRole('button', { name: '고른 칸 비우기' })).toBeNull();
});

it('AC-INT-32-6 표에서 누른 Esc는 고른 칸을 풀 때만 쓰고 고른 칸이 없으면 바깥에 넘긴다', async () => {
  await open([rest, farm, rest]);
  const grid = screen.getByRole('grid');
  fireEvent.click(document.querySelector('tr[data-slot="2"]')!);
  expect(fireEvent.keyDown(grid, { key: 'Escape' })).toBe(false);
  expect(screen.getByTestId('selection').textContent).toBe('선택: 없음');
  expect(fireEvent.keyDown(grid, { key: 'Escape' })).toBe(true);
});

it('AC-INT-32-6 한 편집기가 저장하는 동안 다른 편집기도 저장 중으로 막히고 끝난 결과를 함께 보인다', async () => {
  let finish: (value: unknown) => void = () => {};
  answer = () => new Promise((resolve) => (finish = resolve));
  const factory = source([farm, rest, rest]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const editor = (key: string) => (
    <div data-testid={key}>
      <TurnEditor worldId="w1" selectedCityKey={null} source={factory} />
    </div>
  );
  render(
    <QueryClientProvider client={client}>
      {editor('stage')}
      {editor('page')}
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelectorAll('tr[data-slot="1"]')).toHaveLength(2));
  const page = within(screen.getByTestId('page'));
  const stage = within(screen.getByTestId('stage'));
  fireEvent.click(page.getByRole('button', { name: '밀기' }));
  fireEvent.click(await page.findByRole('button', { name: '저장' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(stage.queryByRole('button', { name: '밀기' })).toBeNull();
  expect(stage.getByText('저장하는 중…')).toBeTruthy();
  await act(async () => finish({ ok: true, revision: 2, slots: [rest, farm, rest] }));
  await waitFor(() => expect(stage.getByText('저장했습니다.')).toBeTruthy());
  expect(stage.getByRole('button', { name: '밀기' })).toBeTruthy();
});
