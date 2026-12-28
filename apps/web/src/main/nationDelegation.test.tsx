// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NationView } from '../game/types';
import { NationDelegation } from './NationDelegation';
import { NationRestrictions } from './NationInfo';

const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('../trpc', async (original) => ({
  ...(await original<typeof import('../trpc')>()),
  useTRPC: () => ({
    nation: {
      get: { queryKey: () => ['nation'] },
      setDelegation: { mutationOptions: (options: object) => ({ ...options, mutationFn: save }) },
      setRestrictions: { mutationOptions: (options: object) => ({ ...options, mutationFn: save }) },
    },
  }),
}));

beforeEach(() => save.mockReset().mockResolvedValue({ status: 'pending' }));
afterEach(cleanup);

type Delegation = NonNullable<NationView['delegation']>;
const value = { nation: true, war: false, promotion: false, finance: false, capital: false };
const show = (delegation?: Delegation) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NationDelegation worldId="w" nation={{ id: 1, delegation } as unknown as NationView} />
    </QueryClientProvider>,
  );
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name, hidden: true });

describe('군주 업무 위임 화면', () => {
  it('AC-INT-32-6 고른 업무를 저장하고 전체를 끄면 나머지를 고를 수 없다', async () => {
    show({ value, pending: null });
    fireEvent.click(box(/수뇌 임명/));
    fireEvent.click(screen.getByRole('button', { name: '저장', hidden: true }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]![0]).toEqual({
      worldId: 'w',
      nationId: 1,
      delegation: { ...value, promotion: true },
    });
    await waitFor(() => expect(box(/국가 업무/).closest('fieldset')!.disabled).toBe(false));
    fireEvent.click(box(/국가 업무/));
    expect(box(/선전포고/).disabled).toBe(true);
    expect(box(/천도/).disabled).toBe(true);
  });
  it('AC-INT-32-6 처리 중에는 잠그고 군주가 아니면 보이지 않는다', () => {
    show({ value, pending: { ...value, war: true } });
    expect(box(/선전포고/).checked).toBe(true);
    expect(box(/선전포고/).closest('fieldset')!.disabled).toBe(true);
    expect(screen.getByRole('status', { hidden: true }).textContent).toContain('적용하고 있습니다');
    cleanup();
    expect(show().container.textContent).toBe('');
  });
});

it('AC-INT-32-6 기밀실 소속 연차를 저장하는 동안에는 값을 고칠 수 없다', async () => {
  let finish!: () => void;
  save.mockReturnValue(new Promise<void>((done) => (finish = done)));
  const restrictions = { recruitmentBlocked: false, warBlocked: false, confidentialYears: 3 };
  const editor = { pending: null, warChanges: 1 };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NationRestrictions
        worldId="w"
        nation={{ id: 1, restrictions: { ...restrictions, editor } } as unknown as NationView}
      />
    </QueryClientProvider>,
  );
  const years = screen.getByLabelText<HTMLInputElement>('기밀실 최소 소속 연차');
  fireEvent.change(years, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('button', { name: '기밀 권한 변경' }));
  await waitFor(() => expect(years.readOnly).toBe(true));
  finish();
  await waitFor(() => expect(years.readOnly).toBe(false));
  expect(save.mock.calls[0]![0]).toMatchObject({ setting: 'confidential', confidentialYears: 5 });
});
