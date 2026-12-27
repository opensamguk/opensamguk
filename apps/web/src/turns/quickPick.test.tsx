// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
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
});
async function open(slots: (typeof rest)[], collapsed = false) {
  const held = vi.fn();
  const factory = source(slots);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (pick: { key: string; seq: number } | null, hidden = false) => (
    <QueryClientProvider client={client}>
      <TurnEditor
        worldId="w1"
        selectedCityKey={null}
        source={factory}
        pickRequest={pick}
        onPickHeld={held}
        collapsed={hidden}
      />
    </QueryClientProvider>
  );
  const view = render(page(null, collapsed));
  await waitFor(() => expect(document.querySelector('tr[data-slot="1"]')).not.toBeNull());
  return {
    held,
    pick: (key: string, seq: number) => act(async () => view.rerender(page({ key, seq }))),
    hide: () => act(async () => view.rerender(page(null, true))),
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

it('저장하지 않은 편집이 있으면 함께 저장하지 않고 넣은 칸을 알린다', async () => {
  const { held, pick } = await open([farm, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(screen.getByRole('button', { name: '밀기' }));
  await screen.findByRole('button', { name: '편집 취소' });
  await pick('market', 1);
  await waitFor(() => expect(screen.getByTestId('quick-note').textContent).toContain('1번 칸에 넣었습니다'));
  expect(row(1)).toContain('상업 투자');
  expect(held).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});

/** 명령 띠에서 묶음을 펴고 상업 투자를 누른다. */
const press = async () => {
  if (!screen.queryByRole('button', { name: '상업 투자' }))
    fireEvent.click(within(screen.getByRole('group', { name: '명령 분류' })).getAllByRole('button')[0]!);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '상업 투자' })));
};

it('칸 목록을 감추면 띠에서 누른 명령도 비어 있는 첫 칸 하나에만 넣는다', async () => {
  const { held, hide } = await open([farm, rest, rest, rest]);
  fireEvent.click(document.querySelector('tr[data-slot="1"]')!);
  fireEvent.click(document.querySelector('tr[data-slot="4"]')!, { ctrlKey: true });
  await hide();
  await press();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(sent().match(/market/g)).toHaveLength(1);
  expect(screen.getByTestId('selection').textContent).toBe('선택: 2번 칸');
  expect(held).not.toHaveBeenCalled();
});

it('칸 목록을 감춘 채 빈 칸이 없으면 띠에서 눌러도 넣지 않고 판을 연다', async () => {
  const { held } = await open([farm, farm], true);
  await press();
  expect(held).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('quick-note').textContent).toContain('비어 있는 칸이 없습니다');
  expect(save).not.toHaveBeenCalled();
});
