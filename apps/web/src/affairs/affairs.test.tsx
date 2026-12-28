// @vitest-environment jsdom
import type { AffairBoard, CandidateBoard, ContestTime, SurveyBoard, SurveyItem } from '@opensamguk/shared';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { affairPollMs } from './AffairsPage';
import { AffairsView, type AffairActions } from './AffairsView';
import { CandidateCards } from './CandidatePicker';
import { readOptions, SurveyView } from './SurveyView';

vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<object>()),
  getRouteApi: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
afterEach(cleanup);

const when: ContestTime = { tick: 0, year: 191, month: 3, at: null };
const no = (reason: string) => ({ ok: false as const, code: 'BAD_STATE', reason });
const yes = { ok: true as const };
const board = (extra: Partial<AffairBoard> = {}): AffairBoard => ({
  enabled: true,
  worldId: 'w',
  status: 'RUNNING',
  now: when,
  settling: false,
  me: { generalId: 1, name: '조조', nationId: 1, gold: 1000, rice: 1000 },
  pending: [],
  points: 5000,
  costs: { buyUnique: 3000, checkOwner: 1000 },
  items: [{ slot: 'weapon', key: 'weapon_15', name: '의천검', unique: true }],
  allowed: { buyUnique: yes, vacation: yes, retreat: no('이미 아군 도시입니다.'), leave: yes, uprise: yes },
  uniqueOrdered: false,
  portrait: { current: null, own: 1_000_001 },
  vacationing: false,
  early: false,
  repick: null,
  people: [{ id: 7, name: '유비', nation: null }],
  invasion: { allowed: no('천하를 통일한 뒤에 부를 수 있습니다.'), current: null },
  ...extra,
});
const actions = () => ({
  simple: vi.fn(),
  drop: vi.fn(),
  checkOwner: vi.fn(),
  portrait: vi.fn(),
  invade: vi.fn(),
  repick: vi.fn(),
});
const show = (value: AffairBoard, act: AffairActions = actions()) =>
  render(<AffairsView board={value} busy={null} notice={null} worldId="w" actions={act} />);

describe('신상 화면 (AC-INT-32-6)', () => {
  it('장비 버리기는 한 번 더 물은 뒤에 보낸다', () => {
    const act = actions();
    show(board(), act);
    fireEvent.click(screen.getByRole('button', { name: '버리기' }));
    expect(act.drop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '네, 버리기' }));
    expect(act.drop).toHaveBeenCalledWith(expect.objectContaining({ slot: 'weapon', key: 'weapon_15' }));
  });
  it('확인하는 사이 장비가 바뀌면 확인을 처음부터 다시 받는다', () => {
    const act = actions();
    const { rerender } = show(board(), act);
    fireEvent.click(screen.getByRole('button', { name: '버리기' }));
    const items: AffairBoard['items'] = [{ slot: 'weapon', key: 'weapon_01', name: '단도', unique: false }];
    rerender(<AffairsView board={board({ items })} busy={null} notice={null} worldId="w" actions={act} />);
    expect(screen.queryByRole('button', { name: '네, 버리기' })).toBeNull();
    expect(act.drop).not.toHaveBeenCalled();
  });
  it('휴가, 무작위 유니크, 주인 확인, 초상을 보낸다', () => {
    const act = actions();
    show(board(), act);
    fireEvent.click(screen.getByRole('button', { name: '휴가 내기' }));
    fireEvent.click(screen.getByRole('button', { name: '무작위 유니크 사기' }));
    expect(act.simple.mock.calls).toEqual([['vacation'], ['buyUnique']]);
    fireEvent.change(screen.getByLabelText('장수'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: '주인 확인' }));
    expect(act.checkOwner).toHaveBeenCalledWith(7);
    fireEvent.click(screen.getByRole('button', { name: '내 초상 쓰기' }));
    expect(act.portrait).toHaveBeenCalledWith(1_000_001);
  });
  it('첫 달이 지나면 거병만 사라지고 삭제는 남으며, 둘 다 확인을 거쳐 보낸다', () => {
    const later = actions();
    show(board(), later);
    expect(screen.queryByText('사전 거병')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '장수 지우기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 장수 지우기' }));
    expect(later.simple.mock.calls).toEqual([['leave']]);
    cleanup();
    const act = actions();
    show(board({ early: true }), act);
    fireEvent.click(screen.getByRole('button', { name: '장수 지우기' }));
    fireEvent.click(screen.getByRole('button', { name: '그만두기' }));
    fireEvent.click(screen.getByRole('button', { name: '거병하기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 거병하기' }));
    expect(act.simple.mock.calls).toEqual([['uprise']]);
  });
  it('통일한 군주는 난이도를 골라 이민족을 부르고, 부른 뒤에는 결과를 본다', () => {
    const act = actions();
    show(board({ status: 'ENDED', invasion: { allowed: yes, current: null } }), act);
    fireEvent.change(screen.getByLabelText('난이도'), { target: { value: 'hard' } });
    fireEvent.click(screen.getByRole('button', { name: '이민족 부르기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 이민족 부르기' }));
    expect(act.invade).toHaveBeenCalledWith('hard');
    cleanup();
    show(
      board({ invasion: { allowed: no('이미 불렀습니다.'), current: { level: 'easy', started: when, won: null } } }),
    );
    expect(screen.getByText(/쉬움 난이도로 불렀습니다/).textContent).toContain('아직 싸우고 있습니다');
    expect(screen.queryByRole('button', { name: '이민족 부르기' })).toBeNull();
  });
  it('장수가 없으면 만들기로 안내하고, 기다리는 요청이 있으면 자주 읽는다', () => {
    show(board({ me: null }));
    expect(screen.getByText('이 월드에 장수가 없습니다')).toBeTruthy();
    expect(affairPollMs(board())).toBe(60_000);
    expect(affairPollMs(board({ pending: [{ requestId: 'r', kind: 'affair.vacation' }] }))).toBe(2_000);
  });
});

describe('장수 후보 (AC-INT-32-6)', () => {
  it('능력치와 숙련을 보이고 이미 있는 이름은 고를 수 없다', () => {
    const row = {
      index: 0,
      name: '장하',
      sex: 'FEMALE' as const,
      stats: { leadership: 70, strength: 60, intel: 50 },
      specialty: '돌격',
      proficiency: [{ name: '보병', value: 100, grade: 'C' }],
      taken: false,
    };
    const pick = vi.fn();
    const value: CandidateBoard = {
      enabled: true,
      worldId: 'w',
      window: 3,
      changes: when,
      rows: [row, { ...row, index: 1, name: '조조', taken: true }],
    };
    render(<CandidateCards board={value} picked={null} onPick={pick} />);
    const card = screen.getByRole('button', { name: /장하/ });
    expect(card.textContent).toContain('통솔 70, 무력 60, 지력 50');
    fireEvent.click(card);
    expect(pick).toHaveBeenCalledWith(0);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /조조/ }).disabled).toBe(true);
  });
});

const survey = (extra: Partial<SurveyItem> = {}): SurveyItem => ({
  id: 5,
  revision: 2,
  title: '다음 기수',
  body: '',
  options: ['60분', '30분', '10분'],
  multiple: 2,
  reveal: 'after_vote',
  createdAt: '2026-12-26T00:00:00.000Z',
  endsAt: null,
  open: true,
  mine: null,
  voters: 0,
  counts: null,
  comments: 0,
  ...extra,
});
const surveys = (rows: SurveyItem[], admin = false): SurveyBoard => ({
  worldId: 'w',
  admin,
  me: { generalId: 1, name: '조조' },
  gold: 500,
  rows,
});
const surveyActions = () => ({
  vote: vi.fn(),
  comment: vi.fn(async () => true),
  create: vi.fn(async () => true),
  update: vi.fn(async () => true),
  close: vi.fn(),
});
const showSurvey = (value: SurveyBoard, act = surveyActions()) =>
  render(
    <SurveyView
      board={value}
      surveyId={value.rows[0]?.id ?? null}
      comments={[]}
      busy={false}
      notice={null}
      onPick={vi.fn()}
      actions={act}
    />,
  );

describe('설문 화면 (AC-INT-32-6)', () => {
  it('정한 수까지만 고르고 투표한다', () => {
    const act = surveyActions();
    showSurvey(surveys([survey()]), act);
    for (const name of ['30분', '60분', '10분']) fireEvent.click(screen.getByRole('checkbox', { name }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '10분' }).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '투표' }));
    expect(act.vote).toHaveBeenCalledWith(5, 2, [0, 1]);
    expect(screen.queryByRole('group', { name: '설문 관리' })).toBeNull();
  });
  it('고르는 사이 설문이 바뀌면 고른 항목을 비우고 알린다', () => {
    const act = surveyActions();
    const page = (item: SurveyItem) => (
      <SurveyView
        board={surveys([item])}
        surveyId={5}
        comments={[]}
        busy={false}
        notice={null}
        onPick={vi.fn()}
        actions={act}
      />
    );
    const { rerender } = render(page(survey()));
    fireEvent.click(screen.getByRole('checkbox', { name: '60분' }));
    rerender(page(survey({ revision: 3, options: ['10분', '30분', '60분'] })));
    expect(screen.getByText(/설문 내용이 바뀌어/)).toBeTruthy();
    for (const box of screen.getAllByRole<HTMLInputElement>('checkbox')) expect(box.checked).toBe(false);
    fireEvent.click(screen.getByRole('checkbox', { name: '60분' }));
    fireEvent.click(screen.getByRole('button', { name: '투표' }));
    expect(act.vote).toHaveBeenCalledWith(5, 3, [2]);
  });
  it('장수의 앞 주인이 이미 투표했으면 그렇게 알리고 투표하지 못하게 한다', () => {
    showSurvey(surveys([survey({ mine: [], voters: 1 })]));
    expect(screen.getByText(/앞 주인이 이미 투표했습니다/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '투표' })).toBeNull();
  });
  it('투표한 뒤에는 결과를 보이고 다시 투표하지 못한다', () => {
    showSurvey(surveys([survey({ mine: [0], voters: 4, counts: [3, 1, 0] })]));
    expect(screen.getByText('3표 (75.0%)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '투표' })).toBeNull();
  });
  it('관리자는 설문을 열고, 표가 없을 때만 고친다', async () => {
    const act = surveyActions();
    showSurvey(surveys([], true), act);
    fireEvent.click(screen.getByRole('button', { name: '새 설문' }));
    const form = within(screen.getByRole('form', { name: '새 설문' }));
    fireEvent.change(form.getByLabelText('제목'), { target: { value: '속도' } });
    fireEvent.change(form.getByLabelText('항목 (한 줄에 하나씩)'), { target: { value: '빠르게\n\n 느리게 ' } });
    fireEvent.click(form.getByRole('button', { name: '설문 열기' }));
    await waitFor(() => expect(act.create).toHaveBeenCalledTimes(1));
    expect(act.create).toHaveBeenCalledWith(
      { title: '속도', body: '', options: ['빠르게', '느리게'], multiple: 1, reveal: 'after_vote', endsAt: null },
      true,
    );
    cleanup();
    showSurvey(surveys([survey({ voters: 1 })], true));
    expect(screen.queryByRole('button', { name: '보고 있는 설문 고치기' })).toBeNull();
    expect(readOptions(' 가 \n\n나')).toEqual(['가', '나']);
  });
  const editPage = (rows: SurveyItem[], act: ReturnType<typeof surveyActions>, onPick = vi.fn()) => (
    <SurveyView
      board={surveys(rows, true)}
      surveyId={5}
      comments={[]}
      busy={false}
      notice={null}
      onPick={onPick}
      actions={act}
    />
  );
  it('AC-INT-32-5 고치기를 시작했을 때 본 번호를 함께 보내고, 그사이 바뀌었으면 저장하지 않는다', async () => {
    const act = surveyActions();
    const onPick = vi.fn();
    const { rerender } = render(editPage([survey()], act, onPick));
    fireEvent.click(screen.getByRole('button', { name: '보고 있는 설문 고치기' }));
    // 새 설문이 열려도 양식이 닫히지 않게 보던 설문을 고른 것으로 둔다.
    expect(onPick).toHaveBeenCalledWith(5);
    const form = () => within(screen.getByRole('form', { name: '설문 고치기' }));
    fireEvent.change(form().getByLabelText('제목'), { target: { value: '새 제목' } });
    rerender(editPage([survey({ revision: 3, options: ['가', '나'] })], act, onPick));
    expect(form().getByLabelText('제목')).toHaveProperty('value', '새 제목');
    expect(form().getByRole('alert').textContent).toContain('고치는 사이 설문이 바뀌어');
    fireEvent.submit(screen.getByRole('form', { name: '설문 고치기' }));
    expect(act.update).not.toHaveBeenCalled();
    rerender(editPage([survey()], act, onPick));
    fireEvent.click(form().getByRole('button', { name: '고친 내용 저장' }));
    await waitFor(() => expect(act.update).toHaveBeenCalledTimes(1));
    expect(act.update).toHaveBeenCalledWith(5, 2, expect.objectContaining({ title: '새 제목' }));
  });
  it('AC-INT-32-5 고치던 설문이 목록에서 사라지면 새 설문으로 등록하지 않고 알린다', () => {
    const act = surveyActions();
    const { rerender } = render(editPage([survey()], act));
    fireEvent.click(screen.getByRole('button', { name: '보고 있는 설문 고치기' }));
    rerender(editPage([survey({ id: 40 })], act));
    const form = screen.getByRole('form', { name: '설문 고치기' });
    expect(within(form).getByRole('alert').textContent).toContain('목록에서 사라져');
    expect(within(form).getByRole('button', { name: '고친 내용 저장' })).toHaveProperty('disabled', true);
    fireEvent.submit(form);
    expect(act.create).not.toHaveBeenCalled();
    expect(act.update).not.toHaveBeenCalled();
  });
});
