// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCreateActions } from './AdminCreateActions';
import { options, expandedProfile, requestId, requestKey, viewerId, worldId } from './test/createFixture';
import type { CreateInput, CreateOptions, CreateProfile } from './adminCreateModel';

const state = vi.hoisted(() => ({
  me: vi.fn(),
  whoami: vi.fn(),
  settings: vi.fn(),
  versions: vi.fn(),
  create: vi.fn(),
  status: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ invalidate: state.invalidate }), useBlocker: vi.fn() }));
vi.mock('../trpc', () => ({
  useTRPCClient: () => ({
    auth: { me: { query: state.me } },
    admin: {
      whoami: { query: state.whoami },
      world: {
        creationOptions: { query: state.settings },
        creationVersions: { query: state.versions },
        create: { mutate: state.create },
        createStatus: { query: state.status },
      },
    },
  }),
}));
type Kind = 'SCENARIO' | 'MAP' | 'UNIT_SET' | 'STAT_RULES' | 'PORTRAIT_MAP';
const row = (key: string) => {
  const [name, version] = key.split('@');
  return { key, name: name!, version: Number(version ?? 1), contentHash: `hash-${key}` };
};
const baseKeys: Record<Kind, string[]> = {
  SCENARIO: ['integration191', '1030@2'],
  MAP: ['integration', 'che@2'],
  UNIT_SET: ['basic'],
  STAT_RULES: ['five-stats'],
  PORTRAIT_MAP: ['191-map'],
};
const failure = (code: string) =>
  new TRPCClientError(code, { result: { error: { code: -32000, message: code, data: { code } } } });
const pending = (key: string) => ({
  userId: viewerId,
  requestId,
  idempotencyKey: key,
  status: 'PENDING',
  worldId: null,
  error: null,
});
function setup() {
  return render(
    <AdminCreateActions
      viewerId={viewerId}
      disabled={false}
      onAcquire={() => true}
      onRelease={vi.fn()}
      onClear={vi.fn()}
    />,
  );
}
function profileOptions() {
  const legacy = structuredClone(options.profiles[0]!);
  if (!legacy.available) throw new Error('Available fixture required');
  const profile = (id: 'san10-191' | 'san10-empty', year: number, nations: number, minutes: number): CreateProfile => ({
    ...structuredClone(legacy),
    id,
    label: id,
    scenarioTitle: `${year}년 시나리오`,
    startYear: year,
    counts: { ...legacy.counts, nations },
    selection: {
      scenarioKey: `${id}-scenario`,
      mapKey: `${id}-map`,
      unitSetKey: `${id}-units`,
      statRulesKey: `${id}-stats`,
      portraitMapKey: `${id}-portraits`,
    },
    presets: [{ ...legacy.presets[0]!, key: `${id}-preset`, label: `${id} 전용`, turnTermMinutes: minutes }],
    suggestedEndYear: year + 10,
  });
  return {
    ...structuredClone(options),
    profiles: [legacy, profile('san10-empty', 180, 0, 30), profile('san10-191', 191, 21, 120)],
  } satisfies CreateOptions;
}
async function chooseLegacy() {
  const scenario = await screen.findByRole('combobox', { name: '시나리오' });
  await waitFor(() => expect((scenario as HTMLSelectElement).disabled).toBe(false));
  fireEvent.change(scenario, { target: { value: 'integration-v01' } });
}
async function review() {
  fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
  await chooseLegacy();
  await screen.findByLabelText('월드 이름');
  fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '화면 생성' } });
  fireEvent.change(screen.getByLabelText('프리셋'), { target: { value: 'regular' } });
  fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
  await screen.findByRole('dialog');
}
async function submit() {
  fireEvent.click(screen.getByRole('checkbox', { name: '이름, 현재 설정, 시드와 개장 전 생성을 확인했습니다.' }));
  fireEvent.click(screen.getByRole('button', { name: '개장 전 월드 생성 요청' }));
  await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByText('계정과 생성 설정, 요청을 확인하고 있습니다.')).toBeNull());
}
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  state.me.mockResolvedValue({ user: { id: viewerId } });
  state.whoami.mockResolvedValue({ admin: true });
  state.settings.mockResolvedValue(structuredClone(options));
  state.versions.mockImplementation(async (input: { kind: Kind }) => ({
    items: baseKeys[input.kind].map(row),
    next: null,
  }));
  state.create.mockImplementation(async (input: CreateInput) => pending(input.idempotencyKey));
  state.status.mockImplementation(async (input: { idempotencyKey: string }) => pending(input.idempotencyKey));
});
afterEach(cleanup);
const CONSENT = '이름, 현재 설정, 시드와 개장 전 생성을 확인했습니다.';
describe('AC-M3-04 원생성 화면과 실제 요청 전 경계', () => {
  it('AC-P2-30~34 기본 SAN10을 보존하고 확장판의 설명·권장 연도·키를 세 조회와 제출에 연결한다', async () => {
    const value = profileOptions();
    value.profiles.push(structuredClone(expandedProfile));
    state.settings.mockResolvedValue(value);
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    const scenario = await screen.findByRole('combobox', { name: '시나리오' });
    expect((scenario as HTMLSelectElement).value).toBe('san10-191');
    fireEvent.change(scenario, { target: { value: expandedProfile.id } });
    expect(screen.getByText(/철, 목재, 말과 수송망/)).toBeTruthy();
    expect((screen.getByLabelText('종료 연도') as HTMLInputElement).value).toBe('231');
    fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '새 확장 월드' } });
    fireEvent.change(screen.getByLabelText('프리셋'), { target: { value: 'regular' } });
    fireEvent.change(screen.getByLabelText('종료 연도'), { target: { value: '235' } });
    fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
    const confirmation = within(await screen.findByRole('dialog'));
    expect(confirmation.getByText(expandedProfile.label)).toBeTruthy();
    expect(confirmation.getByText(/철, 목재, 말과 수송망/)).toBeTruthy();
    await submit();
    expect(state.settings).toHaveBeenCalledTimes(3);
    for (const [input] of state.settings.mock.calls)
      expect(input).toEqual({ expectedUserId: viewerId, expandedProfiles: true });
    const input = state.create.mock.calls[0]![0] as CreateInput;
    expect(input.featureProfileKey).toBe('expanded-191-v3');
    expect(input).not.toHaveProperty('ruleFeatures');
    expect(input.endYear).toBe(235);
    for (const key of ['featureProfileHash', 'expandedProfiles', 'profileId']) expect(input).not.toHaveProperty(key);
  });
  it('AC-P2-30~34 확장 설정을 읽지 못해도 기존 프로필을 직접 고를 수 있다', async () => {
    const value = profileOptions();
    state.settings.mockResolvedValue({
      ...value,
      profiles: [
        ...value.profiles,
        {
          id: 'integration-v01-expanded',
          label: expandedProfile.label,
          available: false,
          code: 'FEATURE_PROFILE_UNAVAILABLE',
          reason: '확장 설정을 확인하지 못했습니다.',
        },
      ],
    });
    setup();
    await review();
    expect(screen.getByText('확장 설정을 확인하지 못했습니다.')).toBeTruthy();
    await submit();
    expect(state.create.mock.calls[0]![0]).not.toHaveProperty('featureProfileKey');
  });
  it('SAN10 자원이 없으면 기본 선택을 유지해 안내하고 통합판은 직접 골라야 입력한다', async () => {
    const value = profileOptions();
    state.settings.mockResolvedValue({
      ...value,
      profiles: value.profiles.map((profile) =>
        profile.id === 'integration-v01'
          ? profile
          : {
              id: profile.id,
              label: profile.label,
              available: false,
              code: 'RESOURCES_UNAVAILABLE',
              reason: `${profile.id} 게시 자원이 없습니다.`,
            },
      ),
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    const scenario = await screen.findByRole('combobox', { name: '시나리오' });
    expect((scenario as HTMLSelectElement).value).toBe('san10-191');
    const unavailable = within(screen.getByRole('note', { name: '쓸 수 없는 시나리오' }));
    for (const id of ['san10-191', 'san10-empty']) {
      const option = within(scenario).getByRole('option', { name: id }) as HTMLOptionElement;
      expect(option.disabled).toBe(true);
      expect(unavailable.getByText(`${id} 게시 자원이 없습니다.`)).toBeTruthy();
    }
    expect(screen.queryByLabelText('월드 이름')).toBeNull();
    expect(state.create).not.toHaveBeenCalled();
    await chooseLegacy();
    await screen.findByLabelText('월드 이름');
    expect((scenario as HTMLSelectElement).value).toBe('integration-v01');
    expect(state.create).not.toHaveBeenCalled();
  });
  it('확정판의 역사, IF, 공백지를 별도 그룹에 표시한다', async () => {
    const legacy = profileOptions().profiles[0]!;
    if (!legacy.available) throw new Error('Available fixture required');
    const profile = (id: CreateProfile['id'], label: string, scenarioCategory: CreateProfile['scenarioCategory']) => ({
      ...legacy,
      id,
      label,
      scenarioCategory,
      selection: { ...legacy.selection, scenarioKey: id, mapKey: 'san10-expanded' },
    });
    state.settings.mockResolvedValue({
      ...options,
      profiles: [
        profile('san10-expanded-n30', 'IF 시나리오', 'if'),
        profile('san10-expanded-n19', '191년 군웅할거', 'history'),
        profile('san10-expanded-empty', '180년 공백지', 'empty'),
      ],
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    const scenario = await screen.findByRole('combobox', { name: '시나리오' });
    for (const [group, option] of [
      ['역사', '191년 군웅할거'],
      ['IF', 'IF 시나리오'],
      ['공백지', '180년 공백지'],
    ] as const) {
      expect(
        within(within(scenario).getByRole('group', { name: group })).getByRole('option', { name: option }),
      ).toBeTruthy();
    }
    expect((scenario as HTMLSelectElement).value).toBe('san10-expanded-n19');
  });
  it('프로필 순서와 관계없이 SAN10 191년을 기본 선택하고 해당 5자원·10기능만 전송한다', async () => {
    const value = profileOptions();
    state.settings.mockResolvedValue(value);
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    const scenario = await screen.findByRole('combobox', { name: '시나리오' });
    expect((scenario as HTMLSelectElement).value).toBe('san10-191');
    expect(
      within(scenario)
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value),
    ).toEqual(['', 'integration-v01', 'san10-empty', 'san10-191']);
    fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '기본 SAN10' } });
    fireEvent.change(screen.getByRole('combobox', { name: '프리셋' }), {
      target: { value: 'san10-191-preset' },
    });
    expect((screen.getByLabelText('턴 간격 (분)') as HTMLInputElement).value).toBe('120');
    fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
    const confirmation = within(await screen.findByRole('dialog'));
    expect(confirmation.getByText(/191년, 21국, NPC 491명/)).toBeTruthy();
    for (const ref of Object.values(value.profiles[2]!.selection)) expect(confirmation.getByText(ref)).toBeTruthy();
    await submit();
    expect(state.create.mock.calls[0]![0]).toMatchObject({
      ...value.profiles[2]!.selection,
      presetKey: 'san10-191-preset',
      turnTermMinutes: 120,
      endYear: 201,
      fogOfWar: false,
    });
    expect(state.create.mock.calls[0]![0]).not.toHaveProperty('profileId');
  });

  it('공백 프로필로 바꾸면 이전 프리셋과 연도를 버리고 180년·0국과 선택 자원으로 같은 요청을 재접수한다', async () => {
    const value = profileOptions();
    state.settings.mockResolvedValue(value);
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await screen.findByLabelText('월드 이름');
    fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '공백 SAN10' } });
    const preset = screen.getByRole('combobox', { name: '프리셋' }) as HTMLSelectElement;
    fireEvent.change(preset, { target: { value: 'san10-191-preset' } });
    fireEvent.change(screen.getByLabelText('종료 연도'), { target: { value: '209' } });
    fireEvent.change(screen.getByRole('combobox', { name: '시나리오' }), { target: { value: 'san10-empty' } });
    expect(preset.value).toBe('');
    expect((screen.getByLabelText('턴 간격 (분)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('종료 연도') as HTMLInputElement).value).toBe('190');
    expect((screen.getByLabelText('종료 연도') as HTMLInputElement).min).toBe('180');
    expect(within(preset).queryByText(/san10-191/)).toBeNull();
    expect(screen.getByText(/180년, 0국, NPC 491명/)).toBeTruthy();
    fireEvent.change(preset, { target: { value: 'san10-empty-preset' } });
    fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
    const confirmation = within(await screen.findByRole('dialog'));
    expect(confirmation.getByText(/180년, 0국, NPC 491명/)).toBeTruthy();
    expect(confirmation.queryByText(/191년, 21국/)).toBeNull();
    for (const ref of Object.values(value.profiles[1]!.selection)) expect(confirmation.getByText(ref)).toBeTruthy();
    await submit();
    const input = state.create.mock.calls[0]![0] as CreateInput;
    expect(input).toMatchObject({
      ...value.profiles[1]!.selection,
      presetKey: 'san10-empty-preset',
      turnTermMinutes: 30,
      endYear: 190,
      fogOfWar: false,
    });
    expect(input).not.toHaveProperty('profileId');
    state.settings.mockResolvedValue(options);
    fireEvent.click(screen.getByRole('button', { name: '같은 요청 다시 보내기' }));
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    expect(state.create.mock.calls[1]![0]).toBe(input);
  });

  it('선택한 공백 프로필이 재조회에서 사라지면 다른 프로필로 대체하거나 생성하지 않는다', async () => {
    const value = profileOptions();
    state.settings.mockResolvedValue(value);
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await screen.findByLabelText('월드 이름');
    fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '사라진 프로필' } });
    fireEvent.change(screen.getByRole('combobox', { name: '시나리오' }), { target: { value: 'san10-empty' } });
    fireEvent.change(screen.getByRole('combobox', { name: '프리셋' }), {
      target: { value: 'san10-empty-preset' },
    });
    state.settings.mockResolvedValue({
      ...value,
      revision: 'removed-empty',
      profiles: value.profiles.filter((profile) => profile.id !== 'san10-empty'),
    });
    fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
    await screen.findByText('지금 고를 수 있는 시나리오를 선택하세요.');
    expect((screen.getByRole('combobox', { name: '시나리오' }) as HTMLSelectElement).value).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.create).not.toHaveBeenCalled();
  });

  it('폼의 조건부 입력·선택과 확인 체크 상자의 접근 이름은 화면 라벨과 같다', async () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await chooseLegacy();
    await screen.findByLabelText('월드 이름');
    const labels = ['시나리오', '프리셋', '자동 종료', '시드 선택'];
    const exactLabels = () => {
      for (const label of labels) {
        const control = screen.getByRole('combobox', { name: label }) as HTMLSelectElement;
        // 정확 label 검색은 감싼 label의 option 문구까지 읽으므로 role 검색만으로는 놓친다.
        const names = control.getAttribute('aria-label')
          ? [control.getAttribute('aria-label')]
          : Array.from(control.labels ?? [], (element) => element.textContent?.replace(/\s+/g, ' ').trim());
        expect(names).toContain(label);
      }
    };
    const exactInput = (role: 'textbox' | 'spinbutton', label: string) => {
      const control = screen.getByRole(role, { name: label });
      expect(control).toBe(screen.getByLabelText(label, { exact: true }));
      return control;
    };
    const versionLabels = ['시나리오', '지도', '병종', '능력치', '초상'].map((kind) => `${kind} 자원 판`);
    expect(screen.getAllByRole('combobox')).toHaveLength(labels.length + versionLabels.length);
    for (const label of labels)
      expect(screen.getByRole('combobox', { name: label })).toBe(screen.getByLabelText(label, { exact: true }));
    exactLabels();
    fireEvent.change(screen.getByRole('combobox', { name: '프리셋' }), { target: { value: 'regular' } });
    for (const endMode of ['year', 'none']) {
      fireEvent.change(screen.getByRole('combobox', { name: '자동 종료' }), { target: { value: endMode } });
      for (const seedMode of ['auto', 'custom']) {
        fireEvent.change(screen.getByRole('combobox', { name: '시드 선택' }), { target: { value: seedMode } });
        exactLabels();
        const controls = [...labels, ...versionLabels].map((label) => screen.getByRole('combobox', { name: label }));
        controls.push(exactInput('textbox', '월드 이름'), exactInput('spinbutton', '턴 간격 (분)'));
        const fog = screen.getByRole('checkbox', { name: '안개 (다른 나라 정보 가리기)' });
        expect(fog).toBe(screen.getByLabelText('안개 (다른 나라 정보 가리기)', { exact: true }));
        controls.push(fog);
        if (endMode === 'year') controls.push(exactInput('spinbutton', '종료 연도'));
        else expect(screen.queryByRole('spinbutton', { name: '종료 연도' })).toBeNull();
        if (seedMode === 'custom') {
          const seed = exactInput('textbox', '시드');
          controls.push(seed);
          const description = document.getElementById(seed.getAttribute('aria-describedby')!);
          expect(description?.textContent).toBe('게임을 재현할 때 쓰는 시드입니다. 비밀번호나 인증 키는 넣지 마세요.');
        } else expect(screen.queryByRole('textbox', { name: '시드' })).toBeNull();
        expect(new Set(document.querySelectorAll('form input, form select'))).toEqual(new Set(controls));
      }
    }
    fireEvent.change(exactInput('textbox', '월드 이름'), { target: { value: '접근 이름 확인' } });
    fireEvent.change(exactInput('textbox', '시드'), { target: { value: 'label-regression' } });
    fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
    await screen.findByRole('dialog');
    const consent = '이름, 현재 설정, 시드와 개장 전 생성을 확인했습니다.';
    expect(screen.getByRole('checkbox', { name: consent })).toBe(screen.getByLabelText(consent, { exact: true }));
    expect(state.create).not.toHaveBeenCalled();
  });
  it('검토만으로 생성하지 않고 최종 두 번 클릭도 한 요청만 보낸다', async () => {
    setup();
    await review();
    expect(state.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: CONSENT }));
    const button = screen.getByRole('button', { name: '개장 전 월드 생성 요청' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    await screen.findByText('요청을 받음, 생성을 기다리는 중');
    const input = state.create.mock.calls[0]![0] as CreateInput;
    expect(input.expectedUserId).toBe(viewerId);
    expect(input).not.toHaveProperty('ruleFeatures');
    const stored = sessionStorage.getItem(`opensamguk:admin-create:v1:${viewerId}`)!;
    expect(stored).toContain(input.idempotencyKey);
    expect(stored).not.toContain(input.seed!);
    expect(stored).not.toContain('화면 생성');
  });
  it('확인 중 metadata가 바뀌면 POST0으로 다시 확인한다', async () => {
    setup();
    await review();
    state.settings.mockResolvedValue({ ...options, revision: 'changed' });
    fireEvent.click(screen.getByRole('checkbox', { name: CONSENT }));
    fireEvent.click(screen.getByRole('button', { name: '개장 전 월드 생성 요청' }));
    await screen.findByText('생성 설정이 바뀌었습니다. 바뀐 내용을 다시 봐 주세요.');
    expect(state.create).not.toHaveBeenCalled();
    expect((screen.getByRole('checkbox', { name: CONSENT }) as HTMLInputElement).checked).toBe(false);
  });
  it('응답 유실 뒤 수동 재접수는 같은 객체·키·시드이며 focus에 자동POST가 없다', async () => {
    setup();
    await review();
    state.create.mockRejectedValueOnce(new TRPCClientError('network'));
    await submit();
    const first = state.create.mock.calls[0]![0];
    fireEvent.click(screen.getByRole('button', { name: '같은 요청 다시 보내기' }));
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(2));
    expect(state.create.mock.calls[1]![0]).toBe(first);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(state.create).toHaveBeenCalledTimes(2);
  });
  it('현재 계정이 바뀌면 생성0과 권한 재확인이고 다른 계정의 결과를 쓰지 않는다', async () => {
    setup();
    await review();
    state.me.mockResolvedValue({ user: { id: worldId } });
    fireEvent.click(screen.getByRole('checkbox', { name: CONSENT }));
    fireEvent.click(screen.getByRole('button', { name: '개장 전 월드 생성 요청' }));
    await waitFor(() => expect(state.invalidate).toHaveBeenCalled());
    expect(state.create).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('NOT_FOUND 상태조회와 CONFLICT 재접수 모두 새 요청을 열지 않는다', async () => {
    setup();
    await review();
    state.create.mockRejectedValue(failure('CONFLICT'));
    await submit();
    state.status.mockRejectedValue(failure('NOT_FOUND'));
    fireEvent.click(screen.getByRole('button', { name: '요청 상태 보기' }));
    await waitFor(() => expect(state.status).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: '생성 준비 닫기' })).toBeNull();
    expect(state.create).toHaveBeenCalledTimes(1);
  });
  it('reload 포인터는 본인 상태만 수동 조회하고 완료 문구와 UUID를 구분한다', async () => {
    sessionStorage.setItem(
      `opensamguk:admin-create:v1:${viewerId}`,
      JSON.stringify({ version: 1, viewerId, idempotencyKey: requestKey }),
    );
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await screen.findByRole('button', { name: '요청 상태 보기' });
    expect(state.status).not.toHaveBeenCalled();
    expect(state.create).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '같은 요청 다시 보내기' })).toBeNull();
    state.status.mockResolvedValue({ ...pending(requestKey), status: 'DONE', worldId });
    fireEvent.click(screen.getByRole('button', { name: '요청 상태 보기' }));
    await waitFor(() =>
      expect(state.status).toHaveBeenCalledWith(
        { expectedUserId: viewerId, idempotencyKey: requestKey },
        expect.anything(),
      ),
    );
    const completed = await screen.findByText('생성 완료, 개장 전', { exact: true });
    const uuid = screen.getByText(worldId, { exact: true });
    expect(completed.textContent).toBe('생성 완료, 개장 전');
    expect(completed.contains(uuid)).toBe(false);
    expect(screen.getByRole('status').contains(completed)).toBe(true);
    expect(screen.getByRole('status').contains(uuid)).toBe(true);
    expect(screen.queryByLabelText('월드 이름')).toBeNull();
    expect(state.create).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(`opensamguk:admin-create:v1:${viewerId}`)).toBeNull();
  });
  it('깨진 보관 정보는 폼과 생성0으로 막는다', async () => {
    sessionStorage.setItem(`opensamguk:admin-create:v1:${viewerId}`, 'broken');
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await screen.findByText('보관한 요청 정보를 읽지 못했습니다. 요청이 들어갔는지 관리자 기록에서 먼저 봐 주세요.');
    expect(screen.queryByLabelText('월드 이름')).toBeNull();
    expect(state.create).not.toHaveBeenCalled();
  });
  it('도시 규칙 미등록은 고정 사유와 생성0으로 표시한다', async () => {
    state.settings.mockResolvedValue({
      ...options,
      profiles: [
        {
          id: 'integration-v01',
          label: '통합판',
          available: false,
          code: 'RULES_UNAVAILABLE',
          reason: '도시 규칙 준비 중',
        },
      ],
    });
    setup();
    fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
    await screen.findByText('도시 규칙 준비 중');
    expect(screen.queryByLabelText('월드 이름')).toBeNull();
    expect(state.create).not.toHaveBeenCalled();
  });
  it('늦은 생성 응답은 계정 세대가 바뀐 화면에 완료로 표시하지 않는다', async () => {
    let finish!: (value: unknown) => void;
    state.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    setup();
    await review();
    fireEvent.click(screen.getByRole('checkbox', { name: CONSENT }));
    fireEvent.click(screen.getByRole('button', { name: '개장 전 월드 생성 요청' }));
    await waitFor(() => expect(state.create).toHaveBeenCalledTimes(1));
    const input = state.create.mock.calls[0]![0] as CreateInput;
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      finish({ ...pending(input.idempotencyKey), status: 'DONE', worldId });
    });
    expect(screen.queryByText('생성 완료, 개장 전')).toBeNull();
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(`opensamguk:admin-create:v1:${viewerId}`)).toContain(input.idempotencyKey);
  });
  it('429 재접수는 기한 전 비활성이며 시간 경과에 자동으로 쓰지 않는다', async () => {
    setup();
    await review();
    state.create.mockRejectedValue(
      new TRPCClientError('limited', {
        result: { error: { code: -32000, message: 'limited', data: { code: 'TOO_MANY_REQUESTS' } } },
        meta: { response: new Response('', { headers: { 'Retry-After': '1' } }) },
      }),
    );
    await submit();
    const retry = screen.getByRole('button', { name: '같은 요청 다시 보내기' }) as HTMLButtonElement;
    expect(retry.disabled).toBe(true);
    await waitFor(() => expect(retry.disabled).toBe(false), { timeout: 2000 });
    expect(state.create).toHaveBeenCalledTimes(1);
  });
  describe('T4-90 다섯 칸 판 고르기', () => {
    const select = (kind: string) => screen.getByRole('combobox', { name: `${kind} 자원 판` }) as HTMLSelectElement;
    const values = (kind: string) => Array.from(select(kind).options, (option) => option.value);
    async function openForm() {
      fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
      await chooseLegacy();
      await screen.findByLabelText('월드 이름');
      await waitFor(() => expect(select('시나리오').disabled).toBe(false));
      fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '판 고르기' } });
      fireEvent.change(screen.getByLabelText('프리셋'), { target: { value: 'regular' } });
    }
    async function confirm() {
      fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
      return within(await screen.findByRole('dialog'));
    }
    it('다섯 종류를 각자 next가 null일 때까지 cursor로 읽고 중복 없이 정렬해 보인다', async () => {
      const pages: Record<Kind, Array<{ items: string[]; next: string | null }>> = {
        SCENARIO: [
          { items: ['integration191', 'zeta@2'], next: 'a' },
          { items: ['1030@2', 'zeta@2'], next: 'b' },
          { items: ['1030'], next: null },
        ],
        MAP: [
          { items: ['che@2'], next: 'm' },
          { items: ['integration', 'che@10'], next: null },
        ],
        UNIT_SET: [{ items: ['basic'], next: null }],
        STAT_RULES: [{ items: ['five-stats'], next: null }],
        PORTRAIT_MAP: [{ items: ['191-map'], next: null }],
      };
      state.versions.mockImplementation(async (input: { kind: Kind; cursor?: string }) => {
        const list = pages[input.kind];
        const index = input.cursor === undefined ? 0 : list.findIndex((_, i) => list[i - 1]?.next === input.cursor);
        const page = list[index]!;
        return { items: page.items.map(row), next: page.next };
      });
      setup();
      await openForm();
      expect(state.versions.mock.calls.map(([input]) => [input.kind, input.cursor])).toEqual(
        expect.arrayContaining([
          ['SCENARIO', undefined],
          ['SCENARIO', 'a'],
          ['SCENARIO', 'b'],
          ['MAP', undefined],
          ['MAP', 'm'],
          ['UNIT_SET', undefined],
          ['STAT_RULES', undefined],
          ['PORTRAIT_MAP', undefined],
        ]),
      );
      expect(state.versions).toHaveBeenCalledTimes(3 + 2 + 1 + 1 + 1);
      for (const [input, call] of state.versions.mock.calls) {
        expect(input.expectedUserId).toBe(viewerId);
        const keys = input.cursor === undefined ? ['expectedUserId', 'kind'] : ['cursor', 'expectedUserId', 'kind'];
        expect(Object.keys(input).sort()).toEqual(keys);
        expect(call.signal).toBeInstanceOf(AbortSignal);
      }
      expect(values('시나리오')).toEqual(['1030', '1030@2', 'integration191', 'zeta@2']);
      expect(values('지도')).toEqual(['che@2', 'che@10', 'integration']);
      expect(select('시나리오').value).toBe('integration191');
    });
    it('시나리오와 지도를 따로 고르면 정확한 키만 보내고 기본 요약은 보이지 않는다', async () => {
      setup();
      await openForm();
      fireEvent.change(select('시나리오'), { target: { value: '1030@2' } });
      expect(select('지도').value).toBe('integration');
      expect(screen.queryByText(/191년, 21국/)).toBeNull();
      fireEvent.change(select('지도'), { target: { value: 'che@2' } });
      const confirmation = await confirm();
      expect(confirmation.queryByText(/191년, 21국/)).toBeNull();
      expect(confirmation.getByText('1030@2')).toBeTruthy();
      expect(confirmation.getByText('che@2')).toBeTruthy();
      expect(confirmation.getByText(/자원 판 일부 변경/)).toBeTruthy();
      expect(confirmation.getByText(/서버가 확인/)).toBeTruthy();
      await submit();
      const input = state.create.mock.calls[0]![0] as CreateInput;
      expect(input).toMatchObject({
        scenarioKey: '1030@2',
        mapKey: 'che@2',
        unitSetKey: 'basic',
        statRulesKey: 'five-stats',
        portraitMapKey: '191-map',
      });
      expect(Object.keys(input)).not.toContain('ruleFeatures');
      expect(Object.keys(input)).not.toContain('featureProfileKey');
      expect(JSON.stringify(input)).not.toContain('@1');
    });
    it('건드리지 않은 기본 묶음은 이전과 같은 다섯 키를 보내고 규칙 목록은 보내지 않는다', async () => {
      setup();
      await openForm();
      await confirm();
      await submit();
      const input = state.create.mock.calls[0]![0] as CreateInput;
      expect(input).toMatchObject({
        scenarioKey: 'integration191',
        mapKey: 'integration',
        unitSetKey: 'basic',
        statRulesKey: 'five-stats',
        portraitMapKey: '191-map',
      });
      expect(input).not.toHaveProperty('ruleFeatures');
    });
    it('한 종류의 목록이 실패하면 그 칸만 잠그고 다시 시도하며 기본 묶음 제출은 막지 않는다', async () => {
      let broken = true;
      state.versions.mockImplementation(async (input: { kind: Kind }) => {
        if (input.kind === 'UNIT_SET' && broken) throw failure('INTERNAL_SERVER_ERROR');
        return { items: baseKeys[input.kind].map(row), next: null };
      });
      setup();
      await openForm();
      expect(select('병종').disabled).toBe(true);
      expect(select('시나리오').disabled).toBe(false);
      await screen.findByText('병종 판 목록을 읽지 못했습니다.');
      broken = false;
      fireEvent.click(screen.getByRole('button', { name: '병종 판 목록 다시 불러오기' }));
      await waitFor(() => expect(select('병종').disabled).toBe(false));
      expect(screen.queryByText('병종 판 목록을 읽지 못했습니다.')).toBeNull();
      expect(state.versions.mock.calls.filter(([input]) => input.kind === 'UNIT_SET')).toHaveLength(2);
      broken = true;
      fireEvent.change(select('지도'), { target: { value: 'che@2' } });
      fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
      await screen.findByRole('dialog');
      expect(state.create).not.toHaveBeenCalled();
    });
    it('목록이 실패해도 칸을 건드리지 않은 기본 묶음은 검토까지 간다', async () => {
      state.versions.mockRejectedValue(failure('INTERNAL_SERVER_ERROR'));
      setup();
      fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
      await chooseLegacy();
      await screen.findByLabelText('월드 이름');
      for (const kind of ['시나리오', '지도', '병종', '능력치', '초상']) {
        expect(select(kind).disabled).toBe(true);
        expect(screen.getByText(`${kind} 판 목록을 읽지 못했습니다.`)).toBeTruthy();
      }
      fireEvent.change(screen.getByLabelText('월드 이름'), { target: { value: '기본만' } });
      fireEvent.change(screen.getByLabelText('프리셋'), { target: { value: 'regular' } });
      await confirm();
      await submit();
      expect(state.create.mock.calls[0]![0]).toMatchObject({ scenarioKey: 'integration191', mapKey: 'integration' });
    });
    it('게시 목록이 비어 있으면 안내하고 기본 키만 남겨 기본 묶음을 보낸다', async () => {
      state.versions.mockImplementation(async (input: { kind: Kind }) => ({
        items: input.kind === 'PORTRAIT_MAP' ? [] : baseKeys[input.kind].map(row),
        next: null,
      }));
      setup();
      await openForm();
      expect(screen.getByText('게시한 초상 판이 없습니다.')).toBeTruthy();
      expect(values('초상')).toEqual(['191-map']);
      await confirm();
      await submit();
      expect(state.create.mock.calls[0]![0]).toMatchObject({ portraitMapKey: '191-map' });
    });
    it('고른 판이 다시 읽은 목록에서 사라지면 제출을 막고 키를 알린다', async () => {
      setup();
      await openForm();
      fireEvent.change(select('지도'), { target: { value: 'che@2' } });
      state.versions.mockImplementation(async (input: { kind: Kind }) => ({
        items: baseKeys[input.kind].filter((key) => key !== 'che@2').map(row),
        next: null,
      }));
      await act(async () => {
        window.dispatchEvent(new Event('blur'));
      });
      fireEvent.click(screen.getByRole('button', { name: '계정과 생성 설정 다시 확인' }));
      await waitFor(() => expect(select('지도').disabled).toBe(false));
      expect(select('지도').value).toBe('che@2');
      expect(screen.getByRole('alert').textContent).toBe('선택한 판이 게시 목록에 없습니다: che@2');
      fireEvent.click(screen.getByRole('button', { name: '현재 설정 검토' }));
      await screen.findAllByText('선택한 판이 게시 목록에 없습니다: che@2');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(state.create).not.toHaveBeenCalled();
    });
    it('창이 흐려져 세대가 바뀌면 늦은 목록 응답을 버리고 요청을 중단한다', async () => {
      const release: Array<() => void> = [];
      state.versions.mockImplementation(
        (input: { kind: Kind }) =>
          new Promise((resolve) => {
            release.push(() => resolve({ items: baseKeys[input.kind].map(row), next: null }));
          }),
      );
      setup();
      fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
      await waitFor(() => expect(state.versions).toHaveBeenCalledTimes(5));
      await act(async () => {
        window.dispatchEvent(new Event('blur'));
      });
      for (const [, call] of state.versions.mock.calls) expect(call.signal.aborted).toBe(true);
      await act(async () => {
        for (const finish of release) finish();
      });
      expect(screen.queryByRole('combobox', { name: '시나리오 자원 판' })).toBeNull();
      expect(screen.getByRole('button', { name: '계정과 생성 설정 다시 확인' })).toBeTruthy();
      expect(state.create).not.toHaveBeenCalled();
    });
    it('목록 조회가 계정 변경(UNAUTHORIZED)으로 거절되면 양식을 비우고 권한을 다시 확인한다', async () => {
      state.versions.mockRejectedValue(failure('UNAUTHORIZED'));
      setup();
      fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
      await waitFor(() => expect(state.invalidate).toHaveBeenCalled());
      expect(screen.queryByLabelText('월드 이름')).toBeNull();
      expect(screen.queryByRole('combobox', { name: '시나리오 자원 판' })).toBeNull();
      expect(state.create).not.toHaveBeenCalled();
    });
    it('확장 묶음은 서버 묶음 범위만 잠근다: 통합판 확장은 시나리오·지도, 그 밖은 다섯 칸', async () => {
      for (const [featureProfileKey, locked] of [
        ['expanded-191-v3', ['시나리오', '지도']],
        ['expanded-191-v4', ['시나리오', '지도', '병종', '능력치', '초상']],
      ] as const) {
        const value = structuredClone(options);
        value.profiles.push({ ...structuredClone(expandedProfile), featureProfileKey });
        state.settings.mockResolvedValue(value);
        const view = setup();
        fireEvent.click(screen.getByRole('button', { name: '새 월드 생성 준비' }));
        const scenario = await screen.findByRole('combobox', { name: '시나리오' });
        await waitFor(() => expect((scenario as HTMLSelectElement).disabled).toBe(false));
        fireEvent.change(scenario, { target: { value: expandedProfile.id } });
        await waitFor(() => expect(screen.queryByText('게시된 생성 자원을 확인하고 있습니다.')).toBeNull());
        for (const kind of ['시나리오', '지도', '병종', '능력치', '초상'])
          expect(select(kind).disabled).toBe(locked.some((name) => name === kind));
        view.unmount();
        vi.clearAllMocks();
        state.me.mockResolvedValue({ user: { id: viewerId } });
        state.whoami.mockResolvedValue({ admin: true });
        state.versions.mockImplementation(async (input: { kind: Kind }) => ({
          items: baseKeys[input.kind].map(row),
          next: null,
        }));
      }
    });
    it('FAILED는 서버 error.message를 그대로 보이고 비었을 때만 고정 문구를 쓴다', async () => {
      const mismatch = '시나리오와 지도의 짝이 맞지 않습니다: 1030@2 / integration';
      for (const [message, shown] of [
        [mismatch, mismatch],
        ['', '월드 생성 설정을 다시 봐 주세요.'],
      ] as const) {
        state.create.mockImplementation(async (input: CreateInput) => ({
          ...pending(input.idempotencyKey),
          status: 'FAILED',
          error: { code: 'INPUT_INVALID', message },
        }));
        const view = setup();
        await review();
        await submit();
        await screen.findByText(`생성하지 않음: ${shown}`);
        expect(sessionStorage.getItem(`opensamguk:admin-create:v1:${viewerId}`)).toBeNull();
        view.unmount();
        vi.clearAllMocks();
        sessionStorage.clear();
        state.me.mockResolvedValue({ user: { id: viewerId } });
        state.whoami.mockResolvedValue({ admin: true });
        state.settings.mockResolvedValue(structuredClone(options));
        state.versions.mockImplementation(async (input: { kind: Kind }) => ({
          items: baseKeys[input.kind].map(row),
          next: null,
        }));
      }
    });
    it('상태 조회로 받은 FAILED도 서버 문구를 보이고 멱등 재접수는 같은 입력 객체를 쓴다', async () => {
      state.create.mockRejectedValueOnce(new TRPCClientError('network'));
      setup();
      await review();
      await submit();
      const first = state.create.mock.calls[0]![0];
      state.status.mockImplementation(async (input: { idempotencyKey: string }) => ({
        ...pending(input.idempotencyKey),
        status: 'FAILED',
        error: { code: 'RESOURCE_INVALID', message: '게시하지 않은 판입니다: che@9' },
      }));
      fireEvent.click(screen.getByRole('button', { name: '요청 상태 보기' }));
      await screen.findByText('생성하지 않음: 게시하지 않은 판입니다: che@9');
      expect(state.create).toHaveBeenCalledTimes(1);
      expect(state.create.mock.calls[0]![0]).toBe(first);
    });
  });
  it('저장 불가에도 개인정보를 출력하지 않고 복구 한계를 알린다', async () => {
    setup();
    await review();
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('private-storage-canary');
    });
    try {
      await submit();
      await screen.findByText(
        '요청을 되찾을 정보를 이 탭에 남기지 못했습니다. 탭을 닫기 전에 요청 번호와 결과를 봐 두세요.',
      );
      expect(document.body.textContent).not.toContain('private-storage-canary');
    } finally {
      storage.mockRestore();
    }
  });
});
