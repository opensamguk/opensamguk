// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toSaveSlots, toTurn } from '../turns/draft';
import type { Trpc } from '../trpc';
import { readStored } from '../turns/useTurnDraft';
import type {
  AssignmentOfferView,
  NationTurnTab,
  PersonnelApi,
  PersonnelBoard,
  PersonnelRecord,
  RequestState,
} from './contract';
import type { MemberDetail } from './candidates';
import { NATION_SLOT_COUNT, nationDraftKey, nationSource } from './NationTurnsPage';
import { OfferCard } from './OfferBox';
import { CityOfficeResidences } from './OfficeResidence';
import { PersonnelBoardView } from './PersonnelPage';
import { euro, iGa, markAnnounced, noticeFor, readAnnounced, recover, sendAction } from './request';

afterEach(cleanup);

// 서버가 답한 오류. 응답을 못 받은 연결 오류는 TRPCClientError.from(new Error())처럼 data가 없다.
const serverError = (code: string, message: string) =>
  new TRPCClientError(message, { result: { error: { message, code: -32000, data: { code } } } });
const networkError = () => new TRPCClientError('fetch failed');

const fakeApi = (overrides: Partial<PersonnelApi>): PersonnelApi =>
  ({
    officers: vi.fn(),
    act: vi.fn(),
    request: vi.fn(),
    recent: vi.fn(),
    offers: vi.fn(),
    nationTurns: vi.fn(),
    setNationTurns: vi.fn(),
    nationCommands: vi.fn(),
    precheckNation: vi.fn(),
    ...overrides,
  }) as PersonnelApi;

describe('즉시 행동 보내기', () => {
  const accept = { kind: 'offer.respond', offerId: '10-1-2', accept: true } as const;

  it('첫 요청이 연결 오류면 같은 requestId로 한 번 더 보낸다', async () => {
    const applied: RequestState<never> = { status: 'pending', requestId: 'r-1' };
    const act = vi.fn().mockRejectedValueOnce(networkError()).mockResolvedValueOnce(applied);
    const outcome = await sendAction(fakeApi({ act }), 'w', 'r-1', accept);
    expect(outcome).toEqual({ type: 'state', state: applied });
    expect(act).toHaveBeenCalledTimes(2);
    expect(act.mock.calls.map(([input]) => (input as { requestId: string }).requestId)).toEqual(['r-1', 'r-1']);
    expect(act.mock.calls[0]![0]).toEqual({ worldId: 'w', requestId: 'r-1', action: accept });
  });

  it('서버가 답한 거부는 다시 보내지 않고 그 문구를 돌려준다', async () => {
    const act = vi.fn().mockRejectedValue(serverError('CONFLICT', '요청을 처리하는 중입니다'));
    const outcome = await sendAction(fakeApi({ act }), 'w', 'r-2', accept);
    expect(outcome).toEqual({ type: 'error', code: 'CONFLICT', message: '요청을 처리하는 중입니다' });
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('두 번 다 답을 못 받으면 접수 여부를 확인하러 간다', async () => {
    const act = vi.fn().mockRejectedValue(networkError());
    expect(await sendAction(fakeApi({ act }), 'w', 'r-3', accept)).toEqual({ type: 'lost' });
    expect(act).toHaveBeenCalledTimes(2);
  });
});

describe('다시 접속했을 때 되살리기', () => {
  const record = (
    requestId: string,
    kind: PersonnelRecord['kind'],
    status: 'pending' | 'applied',
  ): PersonnelRecord => ({
    kind,
    state:
      status === 'pending'
        ? { status, requestId }
        : {
            status,
            requestId,
            result: { offerStatus: 'ACCEPTED', city: { cityKey: 3, name: '북평' }, dedicationLost: 0 },
          },
  });

  it('대기 중인 접수와 아직 안내하지 않은 끝난 접수를 이 화면 종류만 고른다', () => {
    // personnel.recent는 최신 순이다.
    const records = [
      record('new', 'offer.respond', 'pending'),
      record('appoint', 'personnel.appoint', 'applied'),
      record('mid', 'offer.respond', 'applied'),
      record('seen', 'offer.respond', 'applied'),
      record('old', 'offer.respond', 'applied'),
    ];
    const { pending, unannounced } = recover(records, ['offer.respond'], ['seen']);
    expect(pending?.state.requestId).toBe('new');
    expect(unannounced.map((r) => r.state.requestId)).toEqual(['old', 'mid']);
  });

  it('안내한 requestId는 계정·월드 키에 남고 저장소를 못 쓰면 빈 목록이다', () => {
    const storage = window.localStorage;
    storage.clear();
    markAnnounced(storage, 'k', 'a');
    markAnnounced(storage, 'k', 'b');
    markAnnounced(storage, 'k', 'a');
    expect(readAnnounced(storage, 'k')).toEqual(['b', 'a']);
    const broken = {
      getItem: () => {
        throw new Error('막힘');
      },
      setItem: () => {
        throw new Error('막힘');
      },
    } as unknown as Storage;
    expect(readAnnounced(broken, 'k')).toEqual([]);
    expect(() => markAnnounced(broken, 'k', 'c')).not.toThrow();
  });
});

describe('결과 안내 문구', () => {
  it('조사는 받침에 맞춘다', () => {
    expect(iGa('공손찬')).toBe('공손찬이');
    expect(iGa('조조')).toBe('조조가');
    expect(euro('북평')).toBe('북평으로');
    expect(euro('업')).toBe('업으로');
    expect(euro('낙양')).toBe('낙양으로');
    expect(euro('서주')).toBe('서주로');
    expect(euro('하비')).toBe('하비로');
    expect(euro('장수')).toBe('장수로');
    expect(euro('남皮')).toBe('남皮(으)로');
  });

  it('requestId 결과로만 만들고 대기 중이면 안내하지 않는다', () => {
    const nameOf = (id: number) => (id === 7 ? '관우' : undefined);
    expect(noticeFor('offer.respond', { status: 'pending', requestId: 'r' }, nameOf)).toBeNull();
    expect(
      noticeFor(
        'offer.respond',
        {
          status: 'applied',
          requestId: 'r',
          result: { offerStatus: 'REJECTED', city: { cityKey: 1, name: '업' }, dedicationLost: 120 },
        },
        nameOf,
      ),
    ).toEqual({ tone: 'ok', text: '발령을 거절했습니다. 공헌이 120 줄었습니다.' });
    expect(
      noticeFor(
        'offer.respond',
        {
          status: 'applied',
          requestId: 'r',
          result: { offerStatus: 'ACCEPTED', city: { cityKey: 3, name: '북평' }, dedicationLost: 0 },
        },
        nameOf,
      )?.text,
    ).toBe('발령을 수락해 북평으로 옮겼습니다.');
    expect(
      noticeFor(
        'personnel.appoint',
        { status: 'applied', requestId: 'r', result: { generalId: 7, officerLevel: 11, title: '참모' } },
        nameOf,
      )?.text,
    ).toBe('관우의 직책을 참모로 바꿨습니다.');
    expect(
      noticeFor(
        'personnel.dismiss',
        { status: 'rejected', requestId: 'r', code: 'FORBIDDEN', message: '군주만 임명할 수 있습니다' },
        nameOf,
      ),
    ).toEqual({ tone: 'error', text: '군주만 임명할 수 있습니다' });
  });
});

describe('국가 칸 저장', () => {
  const tab: NationTurnTab = {
    office: { nationId: 4, officerLevel: 11, tenure: 3 },
    officerLevel: 11,
    title: '참모',
    holder: { generalId: 7, name: '관우' },
    edit: { ok: true },
    revision: 9,
    slots: Array.from({ length: NATION_SLOT_COUNT }, (_, i) =>
      i === 0
        ? { commandKey: 'nation_assign', args: { generalId: 2, cityKey: 5 }, name: '발령' }
        : { commandKey: 'rest', args: {}, name: '휴식' },
    ),
  };
  const context = { trpc: {} as Trpc, userId: 'u1', worldId: 'w1' };

  it('저장 입력에 표시 이름이 없고 읽은 office와 revision을 그대로 보낸다', async () => {
    const setNationTurns = vi.fn().mockResolvedValue({ ok: true, revision: 10, slots: tab.slots });
    const source = nationSource(fakeApi({ setNationTurns }), tab, { onOfficeChanged: vi.fn() })(context);
    const list = source.list.select({ tabs: [tab] });
    expect(list.revision).toBe(9);
    await source.save({ revision: list.revision, slots: toSaveSlots(list.slots.map(toTurn)) });
    const input = setNationTurns.mock.calls[0]![0] as { office: unknown; revision: number; slots: unknown[] };
    expect(input.office).toEqual({ nationId: 4, officerLevel: 11, tenure: 3 });
    expect(input.revision).toBe(9);
    expect(input.slots).toHaveLength(12);
    expect(input.slots[0]).toEqual({ commandKey: 'nation_assign', args: { generalId: 2, cityKey: 5 } });
    expect(input.slots.slice(1).every((slot) => slot === null)).toBe(true);
    expect(JSON.stringify(input.slots)).not.toContain('name');
  });

  it('저장 결과는 그 직책 탭의 revision과 칸만 바꾸고 직책 정보와 다른 탭은 그대로 둔다', () => {
    const queryClient = new QueryClient();
    const lord: NationTurnTab = {
      ...tab,
      office: { nationId: 4, officerLevel: 12, tenure: 1 },
      officerLevel: 12,
      title: '군주',
      holder: { generalId: 1, name: '유비' },
      edit: { ok: false, reason: '내 직책 칸이 아닙니다' },
    };
    const source = nationSource(fakeApi({}), tab, { onOfficeChanged: vi.fn() })(context);
    queryClient.setQueryData(source.list.queryKey, { tabs: [lord, tab] });
    const slots = tab.slots.map((slot, i) =>
      i === 1 ? { commandKey: 'nation_reward', args: { generalId: 2, amount: 100 }, name: '포상' } : slot,
    );
    source.writeList(queryClient, { revision: 10, slots });
    expect(queryClient.getQueryData(source.list.queryKey)).toEqual({ tabs: [lord, { ...tab, revision: 10, slots }] });
    expect(source.list.select(queryClient.getQueryData(source.list.queryKey))).toEqual({ revision: 10, slots });
  });

  it('남의 칸은 서버가 준 이유로 읽기 전용이고 내 칸만 실행 시기를 센다', () => {
    const other = { ...tab, edit: { ok: false as const, reason: '내 직책 칸이 아닙니다' } };
    const source = nationSource(fakeApi({}), other, { onOfficeChanged: vi.fn() })(context);
    expect(source.readOnly).toBe('내 직책 칸이 아닙니다');
    expect(source.timed).toBe(false);
    expect(nationSource(fakeApi({}), tab, { onOfficeChanged: vi.fn() })(context).readOnly).toBeNull();
  });

  it('INT-25 남의 칸만 직책자의 다음 턴 시각을 넘겨 실행 시기를 센다', () => {
    const other = { ...tab, edit: { ok: false as const, reason: '내 직책 칸이 아닙니다' } };
    const at = '2026-11-13T09:00:00.000Z';
    expect(
      nationSource(fakeApi({}), other, { onOfficeChanged: vi.fn(), holderNextTurnAt: at })(context).nextTurnAt,
    ).toBe(at);
    // 내 칸은 내 장수의 시각(home.get)으로 센다.
    expect(
      nationSource(fakeApi({}), tab, { onOfficeChanged: vi.fn(), holderNextTurnAt: at })(context).nextTurnAt,
    ).toBeUndefined();
  });

  it('초안 키는 계정·월드와 본 직책(tenure 포함)마다 다르다', () => {
    const key = nationDraftKey('u1', 'w1', tab.office);
    expect(key).not.toBe(nationDraftKey('u1', 'w1', { ...tab.office, tenure: 4 }));
    expect(key).not.toBe(nationDraftKey('u1', 'w1', { ...tab.office, officerLevel: 10 }));
    expect(key).not.toBe(nationDraftKey('u2', 'w1', tab.office));
    expect(nationSource(fakeApi({}), tab, { onOfficeChanged: vi.fn() })(context).storageKey).toBe(key);
  });

  it('12칸 초안만 읽는다', () => {
    const storage = window.sessionStorage;
    const draft = (n: number) => ({
      draft: { baseRevision: 1, ops: [], turns: Array.from({ length: n }, () => ({ commandKey: 'rest', args: {} })) },
      pending: null,
    });
    storage.setItem('a', JSON.stringify(draft(12)));
    storage.setItem('b', JSON.stringify(draft(30)));
    expect(readStored(storage, 'a', 12).draft?.turns).toHaveLength(12);
    expect(readStored(storage, 'b', 12).draft).toBeNull();
    expect(readStored(storage, 'b').draft?.turns).toHaveLength(30);
  });

  it('국가 사전 검사의 거부 이유를 편집기 경고 문구로 바꾼다', () => {
    const source = nationSource(fakeApi({}), tab, { onOfficeChanged: vi.fn() })(context);
    const check = source.precheck({ commandKey: 'nation_reward', args: {}, explicit: true });
    expect(check.select({ ok: false, reason: '국고가 모자랍니다' })).toEqual({
      ok: false,
      message: '국고가 모자랍니다',
    });
    expect(check.select({ ok: true })).toEqual({ ok: true });
  });
});

describe('발령 제안 상자', () => {
  const offer: AssignmentOfferView = {
    id: '10-1-2',
    issuer: { generalId: 1, name: '공손찬' },
    targetCity: { cityKey: 3, name: '북평' },
    expires: { year: 191, month: 3, monthsLeft: 1 },
    rejectCost: { dedicationPercent: 10, dedication: 45 },
    respond: { ok: true },
  };

  it('보낸 사람·도시·남은 기한과 거절 비용을 보이고 누르면 한 번 알린다', () => {
    const onRespond = vi.fn();
    render(<OfferCard offer={offer} busy={false} onRespond={onRespond} />);
    expect(screen.getByText('공손찬이 북평으로 발령했습니다, 남은 기한 1개월, 지나면 자동 수락')).toBeTruthy();
    expect(screen.getByText(/거절하면 공헌이 10% 줄어듭니다/).textContent).toContain('45');
    fireEvent.click(screen.getByRole('button', { name: '거절' }));
    expect(onRespond.mock.calls).toEqual([[false]]);
  });

  it('처리 중이면 두 버튼을 막고 다시 눌러도 알리지 않는다', () => {
    const onRespond = vi.fn();
    render(<OfferCard offer={offer} busy onRespond={onRespond} />);
    expect(screen.getByRole('status').textContent).toBe('처리 중');
    fireEvent.click(screen.getByRole('button', { name: /수락/ }));
    expect(onRespond).not.toHaveBeenCalled();
    expect(screen.getByRole('note').textContent).toBe('요청이 아직 진행 중입니다.');
  });

  it('접수 전에도 두 버튼은 막고 상태와 막힌 이유를 보내는 중으로 보인다', () => {
    const onRespond = vi.fn();
    render(<OfferCard offer={offer} busy busyLabel="보내는 중" onRespond={onRespond} />);
    expect(screen.getByRole('status').textContent).toBe('보내는 중');
    fireEvent.click(screen.getByRole('button', { name: /수락/ }));
    expect(onRespond).not.toHaveBeenCalled();
    expect(screen.getByRole('note').textContent).toBe('요청을 보내는 중입니다.');
  });

  it('응답할 수 없으면 서버가 준 이유를 펼친다', () => {
    render(
      <OfferCard
        offer={{ ...offer, respond: { ok: false, reason: '응답을 처리하는 중입니다' } }}
        busy={false}
        onRespond={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /거절/ }));
    expect(screen.getByRole('note').textContent).toBe('응답을 처리하는 중입니다');
  });
});

describe('인사부', () => {
  const board: PersonnelBoard = {
    actorId: 1,
    appoint: { ok: true },
    levels: [
      { officerLevel: 11, title: '참모', holderId: 2 },
      { officerLevel: 10, title: '수뇌', holderId: null },
    ],
    members: [
      {
        generalId: 1,
        name: '유비',
        officerLevel: 12,
        title: '군주',
        isHuman: true,
        city: { cityKey: 1, name: '신야' },
        dedication: 900,
      },
      {
        generalId: 2,
        name: '제갈량',
        officerLevel: 11,
        title: '참모',
        isHuman: false,
        city: { cityKey: 1, name: '신야' },
        dedication: 500,
      },
      {
        generalId: 3,
        name: '조운',
        officerLevel: 1,
        title: '장수',
        isHuman: true,
        city: { cityKey: 2, name: '양양' },
        dedication: 300,
      },
    ],
  };

  const detail = (stats: [number, number, number], extra: Partial<MemberDetail> = {}): MemberDetail => ({
    portraitId: null,
    leadership: stats[0],
    strength: stats[1],
    intel: stats[2],
    personality: null,
    special: null,
    troops: 0,
    injury: 0,
    ...extra,
  });
  const details = new Map<number, MemberDetail>([
    [1, detail([90, 80, 80])],
    [2, detail([70, 30, 100], { personality: '안전', special: '신산' })],
    [3, detail([90, 96, 76], { politics: 65, charm: 81, troops: 3000, injury: 12 })],
  ]);

  it('군주는 후보 카드에서 장수를 골라 빈 자리에 임명하고 앉은 자리는 해임한다', () => {
    const onAppoint = vi.fn();
    const onDismiss = vi.fn();
    render(
      <PersonnelBoardView
        board={board}
        details={details}
        busyTarget={null}
        onAppoint={onAppoint}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByRole('button', { name: /^임명\s*\(사용 불가\)$/ })).toBeTruthy();
    const open = screen.getByRole('button', { name: '수뇌 임명할 장수 고르기' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(open);
    const picker = screen.getByRole('group', { name: '수뇌 임명 후보' });
    expect(open.getAttribute('aria-controls')).toBe(picker.id);
    // 군주는 후보가 아니다. 직책 없는 조운이 먼저, 참모 제갈량은 다른 관직 재직으로 뒤에 둔다.
    const cards = within(picker).getAllByRole('button');
    expect(cards.map((card) => card.getAttribute('data-general-id'))).toEqual(['3', '2']);
    const zhao = cards[0]!;
    expect(zhao.textContent).toContain('양양, 장수');
    expect(zhao.textContent).toContain('임명 가능');
    expect(zhao.querySelector('[data-variant="icon"]')).not.toBeNull();
    expect([...zhao.querySelectorAll('[data-stat]')].map((el) => el.textContent)).toEqual([
      '통솔 90',
      '무력 96',
      '지력 76',
      '정치 65',
      '매력 81',
    ]);
    expect(zhao.textContent).toContain('병력 3,000, 부상 12');
    expect(cards[1]!.textContent).toContain('참모 재직');
    expect(cards[1]!.textContent).toContain('신산');

    fireEvent.click(zhao);
    expect(screen.queryByRole('group', { name: '수뇌 임명 후보' })).toBeNull();
    const appoint = screen.getByRole('button', { name: '임명' });
    expect(document.activeElement).toBe(appoint);
    fireEvent.click(appoint);
    fireEvent.click(screen.getByRole('button', { name: '해임' }));
    expect(onAppoint.mock.calls).toEqual([[3, 10]]);
    expect(onDismiss.mock.calls).toEqual([[2, 11]]);
    expect(screen.getAllByText('사람')).toHaveLength(2);
    expect(screen.getByText('NPC')).toBeTruthy();
  });

  const officeBoard: PersonnelBoard = {
    ...board,
    officeCities: [{ cityKey: 1, name: '신야' }],
    members: [
      ...board.members.map((member) => ({ ...member, resident: member.generalId === 2 })),
      {
        ...board.members[2]!,
        generalId: 4,
        name: '장비',
        officerLevel: 4,
        title: '태수',
        officerCityKey: 1,
        resident: false,
      },
    ],
  };

  it('담당 도시를 골라 지방 장수를 교체하고 조회의 주재 상태를 보인다', () => {
    const onAppoint = vi.fn();
    const onDismiss = vi.fn();
    render(<PersonnelBoardView board={officeBoard} busyTarget={null} onAppoint={onAppoint} onDismiss={onDismiss} />);
    const panel = within(screen.getByRole('region', { name: '지방 관직' }));
    expect(panel.queryByRole('button', { name: '교체 임명' })).toBeNull();
    fireEvent.change(panel.getByLabelText('담당 도시'), { target: { value: '1' } });
    expect(panel.getByText('장비, 부재')).toBeTruthy();
    expect(screen.getByText('현재 신야, 주재')).toBeTruthy();
    expect(screen.getByText('담당 신야, 부재')).toBeTruthy();
    const slot = within(panel.getByRole('group', { name: '태수' }));
    const select = slot.getByLabelText('임명할 장수');
    expect([...select.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['고르세요', '조운']);
    fireEvent.change(select, { target: { value: '3' } });
    fireEvent.click(panel.getByRole('button', { name: '교체 임명' }));
    expect(onAppoint).not.toHaveBeenCalled();
    expect(panel.getByText('기존 담당자 장비 해임 후 신야 태수에 조운 임명')).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: '교체 확인' }));
    expect(onAppoint).toHaveBeenCalledExactlyOnceWith(3, 4, 1);
    fireEvent.click(panel.getByRole('button', { name: '태수 해임' }));
    expect(onDismiss).toHaveBeenCalledExactlyOnceWith(4, 4, 1);
  });

  it('AC-INT-25 자격이 갈려 다른 자리의 후보가 되어도 이름이 겹치는 두 장수를 가린다', () => {
    const free = officeBoard.members.find((member) => member.name === '조운')!;
    const members = [
      ...officeBoard.members,
      { ...free, generalId: 21, name: '순욱1', eligibleLocalOffices: [3, 2] },
      { ...free, generalId: 22, name: '순욱', eligibleLocalOffices: [4, 2] },
    ];
    render(
      <PersonnelBoardView
        board={{ ...officeBoard, members }}
        busyTarget={null}
        onAppoint={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    const panel = within(screen.getByRole('region', { name: '지방 관직' }));
    fireEvent.change(panel.getByLabelText('담당 도시'), { target: { value: '1' } });
    const names = (office: string) =>
      [
        ...within(panel.getByRole('group', { name: office }))
          .getByLabelText('임명할 장수')
          .querySelectorAll('option'),
      ]
        .map((option) => option.textContent)
        .filter((name) => name?.startsWith('순욱'));
    expect(names('태수')).toEqual(['순욱']);
    expect(names('군승')).toEqual(['순욱1']);
  });

  it('AC-INT-32-6 NPC는 한 번, 사람 장수는 두 번 확인한 뒤 추방한다', () => {
    const onExpel = vi.fn();
    const members = officeBoard.members.map((member) => ({
      ...member,
      isHuman: member.name === '장비',
      expellable: member.officerLevel < 5,
    }));
    render(
      <PersonnelBoardView
        board={{ ...officeBoard, members, expel: { ok: true } }}
        busyTarget={null}
        onAppoint={vi.fn()}
        onDismiss={vi.fn()}
        onExpel={onExpel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '조운 추방' }));
    expect(onExpel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '추방 확인' }));
    expect(onExpel).toHaveBeenCalledExactlyOnceWith(3);
    fireEvent.click(screen.getByRole('button', { name: '장비 추방' }));
    fireEvent.click(screen.getByRole('button', { name: '계속' }));
    expect(onExpel).toHaveBeenCalledOnce();
    expect(screen.getByText('다른 사람이 맡은 장수입니다. 그래도 추방합니까?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '추방 확인' }));
    expect(onExpel).toHaveBeenLastCalledWith(4);
  });

  it('AC-INT-32-6 권한이 없으면 추방 칸을 만들지 않는다', () => {
    render(
      <PersonnelBoardView
        board={{ ...officeBoard, expel: { ok: false, reason: '군주와 수뇌만 추방할 수 있습니다.' } }}
        busyTarget={null}
        onAppoint={vi.fn()}
        onDismiss={vi.fn()}
        onExpel={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: /추방/ })).toBeNull();
  });

  it('일반 장수도 담당지와 주재를 읽을 수 있고 임명 입력은 군주에게만 열린다', () => {
    render(
      <PersonnelBoardView
        board={{ ...officeBoard, appoint: { ok: false, reason: '군주만 임명할 수 있습니다' } }}
        busyTarget={null}
        onAppoint={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(screen.getByText('담당 신야, 부재')).toBeTruthy();
    const panel = within(screen.getByRole('region', { name: '지방 관직' }));
    expect(panel.queryByRole('combobox')).toBeNull();
    fireEvent.click(panel.getByRole('button', { name: /지방 관직 임명/ }));
    expect(panel.getByRole('note').textContent).toBe('군주만 임명할 수 있습니다');
  });

  it('도시에서는 공개 관직과 주재만 표시하고 빈 지방 관직을 드러낸다', () => {
    render(
      <CityOfficeResidences
        officers={[
          { generalId: 1, name: '장비', officerLevel: 4, resident: false, isHuman: true, portraitId: null },
          { generalId: 2, name: '제갈량', officerLevel: 11, resident: true, isHuman: false, portraitId: null },
        ]}
      />,
    );
    const panel = within(screen.getByRole('region', { name: '관직 주재' }));
    expect(panel.getByText('태수 장비, 부재')).toBeTruthy();
    expect(panel.getByText('군승 없음')).toBeTruthy();
    expect(panel.getByText('공조 없음')).toBeTruthy();
    expect(panel.getByText('참모 제갈량, 주재')).toBeTruthy();
  });

  it('INT-25 소속 장수 표에 원형 얼굴과 능력치·병력·부상을 두고 고른 장수 줄에 통/무/지를 적는다', () => {
    render(
      <PersonnelBoardView board={board} details={details} busyTarget={null} onAppoint={vi.fn()} onDismiss={vi.fn()} />,
    );
    const table = screen.getByRole('heading', { name: '소속 장수' }).parentElement!.querySelector('table')!;
    expect([...table.querySelectorAll('thead th')].map((th) => th.textContent?.replace(/[▲▼]/g, ''))).toEqual([
      '이름',
      '직책',
      '임관',
      '도시',
      '통솔',
      '무력',
      '지력',
      '정치',
      '매력',
      '병력',
      '부상',
      '공헌',
      '성격과 특기',
    ]);
    const rows = [...table.querySelectorAll('tbody tr')];
    const zhao = rows.find((row) => row.textContent?.includes('조운'))!;
    expect(zhao.querySelector('[data-variant="icon"]')).not.toBeNull();
    expect([...zhao.querySelectorAll('td')].map((td) => td.textContent)).toEqual(
      expect.arrayContaining(['90', '96', '76', '65', '81', '3,000', '12']),
    );
    // 5능력치가 없는 장수의 정치·매력은 —, 부상이 없으면 없음이다.
    const liu = [...rows.find((row) => row.textContent?.includes('유비'))!.querySelectorAll('td')].map(
      (td) => td.textContent,
    );
    expect(liu.slice(4, 11)).toEqual(['90', '80', '80', '—', '—', '0', '없음']);

    fireEvent.click(screen.getByRole('button', { name: '수뇌 임명할 장수 고르기' }));
    const picker = screen.getByRole('group', { name: '수뇌 임명 후보' });
    expect(picker.querySelector('[data-general-id="2"]')?.textContent).toContain('병력 0, 부상 없음');
    fireEvent.click(picker.querySelector('[data-general-id="3"]')!);
    expect(document.querySelector('tr[data-level="10"]')?.textContent).toContain('고른 장수 조운, 통/무/지 90/96/76');
  });

  it('후보는 이름·도시로 거르고 앉은 장수 칸에 소재 도시를 적는다', () => {
    render(
      <PersonnelBoardView board={board} details={details} busyTarget={null} onAppoint={vi.fn()} onDismiss={vi.fn()} />,
    );
    const holder = document.querySelector('tr[data-level="11"]')!;
    expect(holder.textContent).toContain('제갈량');
    expect(holder.textContent).toContain('신야');
    fireEvent.click(screen.getByRole('button', { name: '수뇌 임명할 장수 고르기' }));
    const search = screen.getByLabelText('후보 찾기');
    fireEvent.change(search, { target: { value: '신야' } });
    const picker = screen.getByRole('group', { name: '수뇌 임명 후보' });
    expect(
      within(picker)
        .getAllByRole('button')
        .map((card) => card.getAttribute('data-general-id')),
    ).toEqual(['2']);
    fireEvent.change(search, { target: { value: '없는 이름' } });
    expect(within(picker).getByText('찾는 장수가 없습니다.')).toBeTruthy();
    expect(within(picker).getByText('후보 0명')).toBeTruthy();
  });

  it('군주가 아니면 입력을 열지 않고 서버가 준 이유를 보인다', () => {
    const onAppoint = vi.fn();
    render(
      <PersonnelBoardView
        board={{ ...board, appoint: { ok: false, reason: '군주만 임명할 수 있습니다' } }}
        busyTarget={null}
        onAppoint={onAppoint}
        onDismiss={vi.fn()}
      />,
    );
    // 지방 관직 칸에도 임명 단추와 도시 고르기가 있어 직책 표 안에서만 본다.
    const levels = within(screen.getByRole('region', { name: '직책 바꾸기' }));
    expect(levels.queryByRole('combobox')).toBeNull();
    fireEvent.click(levels.getByRole('button', { name: /임명/ }));
    expect(levels.getByRole('note').textContent).toBe('군주만 임명할 수 있습니다');
    expect(onAppoint).not.toHaveBeenCalled();
  });

  it('처리 중이면 모든 직책 버튼을 막고 그 직책에만 처리 중을 보인다', () => {
    render(<PersonnelBoardView board={board} busyTarget="level-10" onAppoint={vi.fn()} onDismiss={vi.fn()} />);
    // 지방 관직 칸에도 임명 단추와 도시 고르기가 있어 직책 표 안에서만 본다.
    const levels = within(screen.getByRole('region', { name: '직책 바꾸기' }));
    expect(levels.queryByRole('combobox')).toBeNull();
    expect(levels.getAllByRole('status').map((s) => s.closest('tr')?.getAttribute('data-level'))).toEqual(['10']);
  });

  it('인사 접수 전에는 모든 직책을 막고 보낸 직책에만 보내는 중을 보인다', () => {
    const onAppoint = vi.fn();
    const onDismiss = vi.fn();
    render(
      <PersonnelBoardView
        board={board}
        busyTarget="level-10"
        busyLabel="보내는 중"
        onAppoint={onAppoint}
        onDismiss={onDismiss}
      />,
    );
    // 지방 관직 칸에도 임명 단추와 도시 고르기가 있어 직책 표 안에서만 본다.
    const levels = within(screen.getByRole('region', { name: '직책 바꾸기' }));
    expect(levels.queryByRole('combobox')).toBeNull();
    expect(levels.getByRole('status').textContent).toBe('보내는 중');
    fireEvent.click(levels.getByRole('button', { name: /임명/ }));
    expect(onAppoint).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(levels.getByRole('note').textContent).toBe('요청을 보내는 중입니다.');
  });
});
