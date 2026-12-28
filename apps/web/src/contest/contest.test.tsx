// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openProblem, ResourceAuctionView, UniqueAuctionView } from './AuctionView';
import { formatWhen, parseAuctionSearch, parseTournamentSearch, readAmount, sections, seatState } from './contestView';
import { NationBettingDetailView } from './NationBettingView';
import {
  auctionBoard,
  bettingBoard,
  bracket,
  detail,
  nationDetail,
  rankings,
  tournamentBoard,
  uniqueBoard,
  uniqueRow,
  when,
} from './testFixture';
import { TournamentBettingView } from './TournamentBettingView';
import { TournamentBoardView } from './TournamentBoardView';
import { contestPollMs } from './TournamentPage';
import { TournamentDetailView, TournamentRankingsView } from './TournamentRecordsView';

vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<object>()),
  getRouteApi: () => ({}),
}));
afterEach(cleanup);
const idle = { busy: null, notice: null };
const actions = () => ({ join: vi.fn(), setAuto: vi.fn(), start: vi.fn(), cancel: vi.fn() });

describe('겨루기 화면의 순수 함수 (AC-INT-32-1)', () => {
  it('주소의 탭과 번호를 가려 읽는다', () => {
    expect(parseTournamentSearch({ tab: 'nations', id: '3' })).toEqual({ tab: 'nations', id: 3 });
    expect(parseTournamentSearch({ tab: 'betting', id: 3 })).toEqual({ tab: 'betting' });
    expect(parseTournamentSearch({ tab: 'history', id: '-1' })).toEqual({ tab: 'history' });
    expect(parseTournamentSearch({ tab: '없음' })).toEqual({ tab: 'board' });
    expect(parseAuctionSearch({ tab: 'x' })).toEqual({ tab: 'resource' });
  });
  it('월드가 멈췄으면 게임 연월만 적고, 돌고 있으면 시각을 붙인다', () => {
    const at = new Date(2026, 11, 25, 9, 5);
    expect(formatWhen(when(3))).toBe('194년 3월');
    expect(formatWhen(when(3, at.toISOString()), at)).toBe('194년 3월 (09:05)');
    expect(formatWhen(when(3, at.toISOString()), new Date(2026, 11, 24))).toBe('194년 3월 (12월 25일 09:05)');
  });
  it('단위와 범위를 벗어난 금액은 받지 않는다', () => {
    const rules = { min: 10, max: 100, step: 10 };
    expect(['10', '100', '15', '5', '110', '', '1.5'].map((text) => readAmount(text, rules))).toEqual([
      10,
      100,
      null,
      null,
      null,
      null,
      null,
    ]);
  });
  it('단계마다 앞 단계의 순위를 남기고 대진의 이긴 쪽을 가린다', () => {
    expect(sections(1)).toEqual({ knockout: false, final: false, preliminary: true });
    expect(sections(6)).toEqual({ knockout: true, final: true, preliminary: true });
    const [played, waiting] = [bracket(1)[0]!, bracket(1)[1]!];
    expect([seatState(played, played.attacker), seatState(played, played.defender)]).toEqual(['win', 'lose']);
    expect(seatState(waiting, waiting.attacker)).toBe('wait');
  });
  it('경기 간격에 맞춰 다시 읽고, 기다리는 요청이 있으면 더 자주 본다', () => {
    const board = tournamentBoard(8);
    expect(contestPollMs(board)).toBe(10_000);
    expect(contestPollMs({ ...board, pending: [{}] })).toBe(2_000);
    expect(contestPollMs({ ...board, status: 'ENDED' })).toBe(60_000);
  });
});

describe('토너먼트 화면 (AC-INT-32-1)', () => {
  it('모집 중에는 참가 신청과 예선 여덟 조만 보인다', () => {
    const act = actions();
    render(<TournamentBoardView board={tournamentBoard(1)} {...idle} actions={act} />);
    fireEvent.click(screen.getByRole('button', { name: '참가 중' }));
    expect(act.join).toHaveBeenCalledWith(5);
    expect(screen.getAllByRole('article', { name: /조 순위$/ })).toHaveLength(8);
    expect(screen.queryByText('16강 승자전')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /자동 신청/ }));
    expect(act.setAuto).toHaveBeenCalledWith(false);
  });
  it('승자전에서 끝난 경기를 누르면 그 경기의 기록이 나온다', () => {
    render(<TournamentBoardView board={tournamentBoard(8)} {...idle} actions={actions()} />);
    fireEvent.click(screen.getByRole('button', { name: '16강 1경기 관우 대 장비 기록 보기' }));
    expect(within(screen.getByRole('article', { name: '16강 1경기' })).getByText(/분노의 일격/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: '대회 관리' })).toBeNull();
  });
  it('관리자에게만 대회를 열고 멈추는 단추가 보인다', () => {
    const act = actions();
    const ok = { ok: true } as const;
    const board = { ...tournamentBoard(null), admin: { canStart: ok, canCancel: ok } };
    render(<TournamentBoardView board={board} {...idle} actions={act} />);
    fireEvent.click(screen.getByRole('button', { name: '대회 열기' }));
    expect(act.start).toHaveBeenCalledOnce();
    expect(screen.getByText('지난 대회 결과')).toBeTruthy();
  });
  it('대회 멈추기는 보고 있는 대회 번호로 확인받고, 그사이 다음 대회가 열리면 확인을 거둔다', () => {
    const act = actions();
    const ok = { ok: true } as const;
    const base = tournamentBoard(8);
    const at = (seq: number) => ({
      ...base,
      current: { ...base.current!, seq },
      admin: { canStart: ok, canCancel: ok },
    });
    const { rerender } = render(<TournamentBoardView board={at(5)} {...idle} actions={act} />);
    fireEvent.click(screen.getByRole('button', { name: '대회 멈추기' }));
    expect(screen.getByText(/5번 대회를 지금 멈춥니까/)).toBeTruthy();
    rerender(<TournamentBoardView board={at(6)} {...idle} actions={act} />);
    expect(screen.queryByRole('button', { name: '네, 대회 멈추기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '대회 멈추기' }));
    fireEvent.click(screen.getByRole('button', { name: '네, 대회 멈추기' }));
    expect(act.cancel.mock.calls).toEqual([[6]]);
  });
  it('랭킹은 종목을 바꿔 보고, 끝난 대회는 상금과 조별 순위를 다시 보인다', () => {
    render(<TournamentRankingsView rankings={rankings()} />);
    expect(screen.getAllByRole('row')).toHaveLength(13);
    fireEvent.click(screen.getByRole('button', { name: '설전' }));
    expect(screen.getByText('설전 기록이 아직 없습니다')).toBeTruthy();
    cleanup();
    render(<TournamentDetailView detail={detail()} myId={null} />);
    expect(screen.getAllByRole('article', { name: /조 순위$/ })).toHaveLength(16);
    expect(screen.getByRole('article', { name: '결승 1경기' })).toBeTruthy();
  });
});

describe('베팅 화면 (AC-INT-32-2, AC-INT-32-3)', () => {
  it('장수와 금액을 고르기 전에는 걸 수 없고, 고르면 그대로 보낸다', async () => {
    const onBet = vi.fn(async () => true);
    render(<TournamentBettingView board={bettingBoard()} {...idle} onBet={onBet} />);
    const submit = screen.getByRole('button', { name: '베팅' });
    expect(submit).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: /^여포, 배당/ }));
    fireEvent.click(screen.getByRole('button', { name: '200' }));
    fireEvent.click(submit);
    expect(onBet).toHaveBeenCalledWith(5, expect.objectContaining({ name: '여포' }), 200);
    await waitFor(() => expect(screen.getByLabelText('걸 금')).toHaveProperty('value', ''));
  });
  it('한도를 넘는 금액은 막고, 걸 수 없으면 까닭을 보인다', () => {
    const { rerender } = render(<TournamentBettingView board={bettingBoard()} {...idle} onBet={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^관우, 배당/ }));
    fireEvent.change(screen.getByLabelText('걸 금'), { target: { value: '901' } });
    expect(screen.getByRole('button', { name: '베팅' })).toHaveProperty('disabled', true);
    const canBet = { ok: false, code: 'GOLD', reason: '금 500은 남겨야 합니다.' } as const;
    rerender(<TournamentBettingView board={{ ...bettingBoard(), canBet }} {...idle} onBet={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^베팅\s*\(사용 불가\)$/ }));
    expect(screen.getByRole('note').textContent).toBe('금 500은 남겨야 합니다.');
  });
  it('AC-INT-32-3 무명장수는 고르지 못하게 잠그고 까닭을 보인다', () => {
    const board = bettingBoard();
    const rows = board.rows.map((row, index) =>
      index === 15 ? { ...row, person: { ...row.person, id: -3, name: '무명장수' }, bettable: false } : row,
    );
    render(<TournamentBettingView board={{ ...board, rows }} {...idle} onBet={vi.fn()} />);
    const card = screen.getByRole('button', { name: '무명장수, 무명장수에게는 걸 수 없습니다' });
    expect(card).toHaveProperty('disabled', true);
    expect(card.textContent).toContain('무명장수에게는 걸 수 없습니다');
    fireEvent.click(card);
    expect(screen.getByText('위에서 장수를 고르세요')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^여포, 배당/ })).toHaveProperty('disabled', false);
  });
  it('국가 베팅은 정해진 수만큼 골라야 하고 순서와 상관없이 같은 표로 보낸다', () => {
    const onBet = vi.fn(async () => true);
    render(<NationBettingDetailView board={nationDetail()} {...idle} onBet={onBet} />);
    const pick = (name: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
    ['손책', '원소', '유비'].forEach(pick);
    fireEvent.change(screen.getByLabelText('걸 유산 포인트'), { target: { value: '50' } });
    expect(screen.getByRole('button', { name: '베팅' })).toHaveProperty('disabled', true);
    pick('조조');
    expect(screen.getByRole('button', { name: /^유표/ })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: '베팅' }));
    expect(onBet).toHaveBeenCalledWith([0, 1, 2, 3], 50);
  });
});

describe('경매 화면 (AC-INT-32-4)', () => {
  it('매물을 고르면 가장 낮은 입찰가부터 시작한다', () => {
    const onBid = vi.fn(async () => true);
    render(<ResourceAuctionView board={auctionBoard()} {...idle} onBid={onBid} onOpen={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '2번, 쌀 2,000' }));
    expect(screen.getByLabelText('입찰가 (금)')).toHaveProperty('value', '1801');
    fireEvent.click(screen.getByRole('button', { name: '입찰' }));
    expect(onBid).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }), 1801);
  });
  it('AC-INT-32-4 최솟값이 오르면 적은 값을 그대로 두고 입찰을 잠근 뒤 까닭을 적는다', () => {
    const onBid = vi.fn(async () => true);
    const page = (nextBid: number) => {
      const board = auctionBoard();
      const buyRice = board.buyRice.map((row) => (row.id === 2 ? { ...row, nextBid } : row));
      return <ResourceAuctionView board={{ ...board, buyRice }} {...idle} onBid={onBid} onOpen={vi.fn()} />;
    };
    const { rerender } = render(page(1801));
    fireEvent.click(screen.getByRole('button', { name: '2번, 쌀 2,000' }));
    const amount = screen.getByLabelText('입찰가 (금)');
    fireEvent.change(amount, { target: { value: '1900' } });
    rerender(page(2501));
    expect(screen.getByLabelText('입찰가 (금)')).toHaveProperty('value', '1900');
    expect(screen.getByText(/적은 값 1,900은 부를 수 있는 가장 낮은 값 2,501보다 적습니다/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '입찰' })).toHaveProperty('disabled', true);
    fireEvent.submit(amount.closest('form')!);
    expect(onBid).not.toHaveBeenCalled();
    fireEvent.change(amount, { target: { value: '2600' } });
    fireEvent.click(screen.getByRole('button', { name: '입찰' }));
    expect(onBid).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }), 2600);
  });
  it('경매를 여는 값이 규칙에 맞지 않으면 까닭을 적고 막는다', () => {
    const board = auctionBoard();
    const draft = { amount: 1000, turns: 24, startBid: 500, finishBid: 2000 };
    expect(openProblem(draft, board)).toBeNull();
    expect(openProblem({ ...draft, amount: 50 }, board)).toContain('수량은 100~10,000');
    expect(openProblem({ ...draft, turns: 25 }, board)).toContain('1~24턴');
    expect(openProblem({ ...draft, startBid: 499 }, board)).toContain('시작가는');
    expect(openProblem({ ...draft, startBid: 1900 }, board)).toContain('시작가의 110%');
    const onOpen = vi.fn(async () => true);
    render(<ResourceAuctionView board={board} {...idle} onBid={vi.fn()} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole('button', { name: '금 내놓기' }));
    fireEvent.change(screen.getByLabelText('수량 (금)'), { target: { value: '3300' } });
    expect(screen.getByRole('button', { name: '경매 열기' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('수량 (금)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: '경매 열기' }));
    expect(onOpen).toHaveBeenCalledWith({ kind: 'sellRice', ...draft });
  });
  it('유니크 경매를 열고, 연장을 바라는 입찰을 보낸다', () => {
    const onBid = vi.fn(async () => true);
    const onOpen = vi.fn(async () => true);
    const view = { ...idle, picked: 4, onPick: vi.fn(), onBid, onOpen };
    const detail = {
      ...uniqueRow(4),
      bids: [{ alias: '하후옥', amount: 6000, mine: false, at: when(1) }],
      points: 9000,
      maxBid: 9000,
    };
    render(<UniqueAuctionView board={uniqueBoard()} detail={detail} detailError={null} {...view} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '입찰' }));
    expect(onBid).toHaveBeenCalledWith(4, 6060, true);

    const open = screen.getByRole('button', { name: '경매 열기' });
    expect(open).toHaveProperty('disabled', true);
    expect(screen.getByRole('option', { name: '적토마' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('구할 유니크'), { target: { value: 'weapon_15' } });
    fireEvent.change(screen.getByLabelText('첫 입찰가 (유산 포인트)'), { target: { value: '9001' } });
    expect(open).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('첫 입찰가 (유산 포인트)'), { target: { value: '5500' } });
    fireEvent.click(open);
    expect(onOpen).toHaveBeenCalledWith('weapon_15', 5500);
  });
  it('유니크 입찰은 서버가 준 한도까지만 받고, 상세를 못 읽으면 다시 읽게 한다', () => {
    const view = { ...idle, picked: 4, onPick: vi.fn(), onBid: vi.fn(async () => true), onOpen: vi.fn() };
    const detail = { ...uniqueRow(4), bids: [], points: 90_000, maxBid: 7000 };
    const { rerender } = render(
      <UniqueAuctionView board={uniqueBoard()} detail={detail} detailError={null} {...view} />,
    );
    const amount = screen.getByRole('spinbutton', { name: /^입찰가/ });
    fireEvent.change(amount, { target: { value: '7001' } });
    expect(screen.getByRole('button', { name: '입찰' })).toHaveProperty('disabled', true);
    fireEvent.change(amount, { target: { value: '7000' } });
    expect(screen.getByRole('button', { name: '입찰' })).toHaveProperty('disabled', false);
    const retry = vi.fn();
    rerender(<UniqueAuctionView board={uniqueBoard()} detail={null} detailError={retry} {...view} />);
    fireEvent.click(screen.getByRole('button', { name: /다시/ }));
    expect(retry).toHaveBeenCalledOnce();
  });
  it('AC-INT-32-4 유니크 경매도 최솟값이 오르면 적은 값과 연장 선택을 그대로 둔다', () => {
    const onBid = vi.fn(async () => true);
    const view = { ...idle, picked: 4, onPick: vi.fn(), onBid, onOpen: vi.fn() };
    const page = (nextBid: number) => (
      <UniqueAuctionView
        board={uniqueBoard()}
        detail={{ ...uniqueRow(4), nextBid, bids: [], points: 9000, maxBid: 9000 }}
        detailError={null}
        {...view}
      />
    );
    const { rerender } = render(page(6060));
    const amount = () => screen.getByRole('spinbutton', { name: /^입찰가/ });
    fireEvent.change(amount(), { target: { value: '6100' } });
    fireEvent.click(screen.getByRole('checkbox'));
    rerender(page(8080));
    expect(amount()).toHaveProperty('value', '6100');
    expect(screen.getByRole('checkbox')).toHaveProperty('checked', true);
    expect(screen.getByRole('button', { name: '입찰' })).toHaveProperty('disabled', true);
    fireEvent.change(amount(), { target: { value: '8100' } });
    fireEvent.click(screen.getByRole('button', { name: '입찰' }));
    expect(onBid).toHaveBeenCalledWith(4, 8100, true);
  });
  it('장비가 없는 월드는 까닭을 보인다', () => {
    const idleView = { ...idle, picked: null, onPick: vi.fn(), onBid: vi.fn(), onOpen: vi.fn() };
    render(<UniqueAuctionView board={auctionBoard()} detail={null} detailError={null} {...idleView} />);
    expect(screen.getByText('이 월드에는 유니크 장비가 없습니다.')).toBeTruthy();
  });
});
