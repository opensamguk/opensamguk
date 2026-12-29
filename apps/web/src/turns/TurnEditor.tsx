import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { createPortal } from 'react-dom';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { emptySlotLabel } from '../policy/policyText';
import { usePolicyQuery } from '../policy/usePolicy';
import { fetchTreatyPage, TRADE_COMMAND_KEY } from '../diplomacy/contract';
import { useTradeCityChoices } from '../diplomacy/tradeTargets';
import { commandName as knownCommandName, distinctNames } from '../game/names';
import { useTRPC } from '../trpc';
import { DisabledReason } from '../ui/DisabledReason';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { errorCode, retryUnlessClientError, serverMessage } from './apiError';
import { describeArgs, withTargets, type ArgNames, type CampaignUnitChoice, type SlotTargets } from './args';
import { useWorldRules, useWorldUnits } from '../game/queries';
import { isDetailedCity, isDetailedGeneral, isMemberNation } from '../game/types';
import type { ArgContext, ArgNeed, RecruitChoices } from './CommandArgsScreen';
import { bandRole } from './commandBand';
import { CommandPicker, equipmentName, type CommandInfo } from './CommandPicker';
import { useEquipment } from '../equipment/useEquipment';
import {
  describeSelection,
  EMPTY,
  quickSelect,
  rangeBetween,
  repeatRange,
  toTurn,
  turnKey,
  type QuickSelect,
  type Turn,
} from './draft';
import { recentCommandsKey, useRecentCommands, type RecentCommand } from './recentCommands';
import { slotTimes, type SlotTime } from './schedule';
import { personalSource, type Check, type DisplaySlot, type TurnSource, type TurnSourceFactory } from './source';
import { commandLeadership, relationLabel } from './targets';
import styles from './TurnEditor.module.css';
import { useStoredSelection, useTurnDraft, type TurnDraftState } from './useTurnDraft';

const ENDED_REASON = '끝난 판이라 예턴을 바꿀 수 없습니다.';

const HOME_POLL_MS = 15_000;

// 예턴 편집기와 예턴 화면 최근 결과의 home.get 주기. 끝난 판이거나 직전 응답이 NOT_FOUND(내 장수 없음)면 멈춘다.
// 같은 쿼리를 관찰하는 위쪽 띠가 상태·모드 전환 때 한 번 무효화하므로 그때 성공하면 주기가 다시 켜진다 (T1-27).
export function homePollMs(ended: boolean) {
  return (query: { state: { error: unknown } }): number | false =>
    ended || errorCode(query.state.error) === 'NOT_FOUND' ? false : HOME_POLL_MS;
}

export interface TurnEditorProps<S extends DisplaySlot = DisplaySlot> {
  worldId: string;
  // 지도에서 고른 도시(city.key). 대상 도시 칸의 기본값으로만 쓴다. 권한 근거가 아니며 편집을 바꾸거나 저장하지 않는다.
  selectedCityKey: number | null;
  // 칸 수와 조회·저장 연결. 없으면 개인 30칸(turns.*)이다. 국가 직책 12칸은 nationTurns.*를 넘긴다 (T2-06).
  source?: TurnSourceFactory<S>;
  // 편집기 위에 같은 초안 훅 상태를 쓰는 부품을 둔다(작전 맞추기, T2-12). 훅을 하나만 두어야 초안이 갈라지지 않는다.
  renderTop?: ((draft: TurnDraftState) => ReactNode) | undefined;
  // 바깥 띠(예턴 창 단추)에 저장 상태를 알린다 (T4-97 U2). 상태 값이 바뀔 때만 부르고, 편집기가 사라지면 null을 넘긴다.
  // 정본은 이 편집기의 초안·revision이며 바깥은 표시만 한다. 같은 함수를 넘겨야 불필요한 재통지가 없다.
  onStatus?: ((status: TurnEditorStatus | null) => void) | undefined;
  // 명령 띠를 편집기 밖(게임 화면 맨 아래)에 그린다(D-106 성 화면). undefined면 편집기 안에 그린다.
  // null이면 띠를 그리지 않는다(자리가 아직 없거나, 전체 지도처럼 명령을 넣지 않는 화면).
  pickerTarget?: HTMLElement | null | undefined;
  // 띠 밖에서 고른 명령(게임 화면의 둥근 명령). seq가 바뀔 때마다 띠에서 누른 것과 같이 처리한다.
  // 이전에 고른 칸은 쓰지 않고 비어 있는 첫 칸 하나에만 넣는다.
  pickRequest?: { key: string; seq: number } | null | undefined;
  // 띠 밖에서 고른 명령을 바로 저장하지 않았을 때 부른다(빈 칸이 없음, 저장하지 않은 편집이 남음). 편집기를 보여 준다.
  onPickHeld?: (() => void) | undefined;
  /** 지금 보이는 화면. 바뀌면 열려 있던 명령 입력 화면을 닫는다. */
  scene?: string | undefined;
  // 칸 목록이 감춰져 있다. 띠에서 고른 명령은 보이지 않는 이전 선택 대신 비어 있는 첫 칸에 넣는다. 이전 선택은 남긴다.
  collapsed?: boolean | undefined;
}

const NO_EMPTY_SLOT = '비어 있는 칸이 없습니다. 바꿀 칸을 고른 뒤 명령을 다시 골라 주세요.';

// 최초 조회·조회 실패·로그인 풀림·읽기 전용·끝난 판은 '저장된 목록'과 따로 둔다. selection은 고른 칸 수다.
export type TurnEditorStatus =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'authLost' }
  | { kind: 'readOnly' }
  | { kind: 'ended' }
  | { kind: 'conflict'; edits: number }
  | { kind: 'saving'; edits: number }
  | { kind: 'unsaved'; edits: number; behind: boolean; selection: number }
  | { kind: 'saved'; behind: boolean; selection: number };

function useStatusReport(onStatus: TurnEditorProps['onStatus'], status: TurnEditorStatus | undefined) {
  // 객체를 매번 새로 만들어도 값이 같으면 다시 알리지 않도록 문자열로 비교한다.
  const key = status ? JSON.stringify(status) : undefined;
  useEffect(() => {
    if (!onStatus || key === undefined) return;
    onStatus(JSON.parse(key) as TurnEditorStatus);
    return () => onStatus(null);
  }, [onStatus, key]);
}

// 예턴 편집기. 예턴 창(T1-16)과 /w/:worldId/turns가 개인 30칸으로, 국가 예턴(T2-06)이 직책 12칸으로 같은 부품을 쓴다.
// 편집 초안·revision·선택·충돌 처리는 이 안에서 한다. 바깥에서 지도 선택이 바뀌거나 조회가 다시 돌아도 초안은 그대로다.
// 개인 칸과 넘겨받은 칸은 칸 모양이 달라 갈래를 나눠 넘긴다. 두 갈래 모두 같은 SourceEditor다.
export function TurnEditor<S extends DisplaySlot>({ source, ...props }: TurnEditorProps<S>) {
  return source ? <SourceEditor {...props} source={source} /> : <SourceEditor {...props} source={personalSource} />;
}

function SourceEditor<S extends DisplaySlot>({
  worldId,
  selectedCityKey,
  source,
  renderTop,
  onStatus,
  pickerTarget,
  pickRequest,
  onPickHeld,
  scene,
  collapsed,
}: Omit<TurnEditorProps<S>, 'source'> & { source: TurnSourceFactory<S> }) {
  const trpc = useTRPC();
  const me = useQuery({ ...trpc.auth.me.queryOptions(), retry: retryUnlessClientError });
  const userId = me.data?.user?.id;
  const made = useMemo(() => (userId ? source({ trpc, userId, worldId }) : null), [source, trpc, userId, worldId]);
  const authLost = Boolean(me.data && !me.data.user);
  // 바깥 통지는 이 한 곳에서만 한다. Editor는 자기 상태를 여기로 올린다. 계정 확인 중과 Editor의 첫 조회는
  // 둘 다 '불러오는 중'이라 Editor로 넘어가도 같은 값을 다시 알리지 않는다 (T4-97 U2).
  const [inner, setInner] = useState<TurnEditorStatus | undefined>(undefined);
  useStatusReport(
    onStatus,
    made
      ? (inner ?? { kind: 'loading' })
      : authLost
        ? { kind: 'authLost' }
        : me.isError
          ? { kind: 'error' }
          : { kind: 'loading' },
  );
  if (!made) {
    if (authLost) return <AuthLost />;
    if (me.isError) return <ErrorState title="불러오지 못했습니다" onRetry={() => void me.refetch()} />;
    return <LoadingState>예턴을 불러오는 중</LoadingState>;
  }
  return (
    <Editor
      key={made.storageKey}
      worldId={worldId}
      recentKey={recentCommandsKey(userId ?? '', worldId)}
      selectedCityKey={selectedCityKey}
      source={made}
      renderTop={renderTop}
      report={onStatus ? setInner : undefined}
      pickerTarget={pickerTarget}
      pickRequest={pickRequest}
      onPickHeld={onPickHeld}
      scene={scene}
      collapsed={collapsed}
    />
  );
}

function AuthLost() {
  const href = useRouterState({ select: (state) => state.location.href });
  return (
    <div className={styles.alert} role="alert">
      <p>로그인이 풀렸습니다. 같은 계정으로 다시 로그인하면 저장하지 않은 편집을 이어서 저장할 수 있습니다.</p>
      <Link to="/login" search={{ next: href }}>
        다시 로그인
      </Link>
    </div>
  );
}

// 명령 띠 자리: 바깥 자리가 있으면 거기에 띄우고(D-106 성 화면 맨 아래), null이면 그리지 않는다.
function placePicker(picker: ReactNode, target: HTMLElement | null | undefined): ReactNode {
  if (target === undefined) return picker;
  return target ? createPortal(picker, target) : null;
}

type PrecheckResult = Check | { ok: 'error'; message: string } | undefined;

function Editor<S extends DisplaySlot>({
  worldId,
  recentKey,
  selectedCityKey,
  source,
  renderTop,
  report,
  pickerTarget,
  pickRequest,
  onPickHeld,
  scene,
  collapsed = false,
}: {
  worldId: string;
  // 최근 넣은 명령을 두는 localStorage 키(계정·월드).
  recentKey: string;
  selectedCityKey: number | null;
  source: TurnSource<S>;
  renderTop?: TurnEditorProps['renderTop'];
  // SourceEditor의 상태 칸(setState)이다. 바깥 통지와 중복 판정은 SourceEditor가 한다.
  report?: ((status: TurnEditorStatus | undefined) => void) | undefined;
  pickerTarget?: HTMLElement | null | undefined;
  pickRequest?: { key: string; seq: number } | null | undefined;
  onPickHeld?: (() => void) | undefined;
  /** 지금 보이는 화면. 바뀌면 열려 있던 명령 입력 화면을 닫는다. */
  scene?: string | undefined;
  collapsed?: boolean | undefined;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const state = useTurnDraft(worldId, source);
  const { server, turns, serverTurns, draft, pending, notice } = state;
  const slotCount = source.slotCount;
  const readOnly = source.readOnly;

  const commands = useQuery({
    queryKey: source.commands.queryKey,
    queryFn: source.commands.queryFn,
    select: source.commands.select,
    staleTime: Infinity,
    retry: retryUnlessClientError,
  });
  const map = useQuery({
    ...trpc.world.map.queryOptions({ worldId }),
    staleTime: 30_000,
    retry: retryUnlessClientError,
  });
  const summary = useQuery({ ...trpc.world.summary.queryOptions({ worldId }), retry: retryUnlessClientError });
  // 끝난 판은 예턴을 바꿀 수 없다. 서버도 거부하므로 화면은 막고 이유만 보여 주며 주기 조회도 멈춘다 (T1-27).
  const ended = summary.data?.status === 'ENDED';
  const home = useQuery({
    ...trpc.home.get.queryOptions({ worldId }),
    refetchInterval: homePollMs(ended),
    retry: retryUnlessClientError,
  });
  // 빈 칸이 실제로 무엇을 할지 보여 주려고 지금 방침을 읽는다. 못 읽으면 빈 칸은 휴식으로 보인다.
  const policy = usePolicyQuery(worldId);
  const emptyLabel = emptySlotLabel(policy.data);
  const autoplay = source.timed && source.walletKind !== 'nation' ? home.data?.general.autoplay : undefined;

  const [picked, setSelected] = useStoredSelection(source.storageKey);
  // 명령 띠가 넣을 칸(selected)과 직접 고른 칸(picked)은 다르다. 명령 띠가 밖에 있는 게임 화면에서는 고른 칸이 없거나
  // 판이 닫혀 있으면 비어 있는 첫 칸에 넣는다. 표의 선택 표시, 비우기, 반복은 직접 고른 칸만 쓴다.
  const emptySlot = turns?.findIndex((turn) => !turn.explicit) ?? -1;
  const automatic = collapsed || (pickerTarget !== undefined && picked.size === 0);
  const selected = useMemo<ReadonlySet<number>>(
    () => (automatic ? new Set(emptySlot < 0 ? [] : [emptySlot]) : picked),
    [automatic, emptySlot, picked],
  );
  const [anchor, setAnchor] = useState<number | null>(null);
  const [focus, setFocus] = useState(0);
  const [shiftBy, setShiftBy] = useState('1');
  const [times, setTimes] = useState('1');
  const rowRefs = useRef<Array<HTMLTableRowElement | null>>([]);
  const focusRef = useRef<HTMLButtonElement | null>(null);
  const helpId = useId();
  const [recent, rememberRecent] = useRecentCommands(recentKey);

  // 서버 목록이 바뀌면(저장·턴 실행) 사전 검사도 새로 받는다. 장수 상태가 바뀌었을 수 있다.
  const revision = server.data?.revision;
  const precheckRoot = source.precheckRoot;
  useEffect(() => {
    if (revision !== undefined) void queryClient.invalidateQueries({ queryKey: precheckRoot });
  }, [revision, queryClient, precheckRoot]);

  const commandList: CommandInfo[] = useMemo(() => commands.data ?? [], [commands.data]);
  const equipment = useEquipment(
    worldId,
    home.data?.general.id,
    commandList.some((command) => command.key === 'equipment_trade'),
  );
  // 교역 명령의 대상 도시는 교역 조약이 있는 이웃 도시만 후보로 둔다 (T2-08). 저장은 이 편집기의 같은 경로로 한다.
  const cityChoicesFor = useTradeCityChoices(
    worldId,
    commandList.some((c) => c.key === TRADE_COMMAND_KEY),
  );
  const commandName = useCallback(
    (key: string) => commandList.find((c) => c.key === key)?.name ?? knownCommandName(key),
    [commandList],
  );
  const cities = useMemo(() => map.data?.cities ?? [], [map.data]);
  const nations = useMemo(() => map.data?.nations ?? [], [map.data]);
  const generals = source.generals;
  // 월드 병종표 (T4-86). 불러오는 중·오류여도 병종 없는 명령·표·저장은 그대로 쓰고 병종은 번호로 적는다.
  const { units, note: unitNote, recruitment } = useWorldUnits(worldId);
  const city = home.data?.city;
  const needsRecruitmentRefresh = recruitment?.cityKey != null && city != null && recruitment.cityKey !== city.key;
  useEffect(() => {
    if (needsRecruitmentRefresh)
      void queryClient.invalidateQueries({ queryKey: trpc.resources.worldRules.queryKey({ worldId }) });
  }, [needsRecruitmentRefresh, city?.key, queryClient, trpc, worldId]);
  const rules = useWorldRules(worldId);

  // 인자 입력 화면이 국가·장수 대상을 열면 그때부터 받는 조회 (INT-25 3단계). 한 번 열면 편집기가 있는 동안 계속 쓴다.
  const [needs, setNeeds] = useState<Record<ArgNeed, boolean>>({
    nations: false,
    generals: false,
    recruits: false,
    hosts: false,
  });
  const onNeed = useCallback(
    (kind: ArgNeed) => setNeeds((prev) => (prev[kind] ? prev : { ...prev, [kind]: true })),
    [],
  );
  const myNationId = home.data?.general.nationId ?? null;
  // 같은 국가 장수 상세(능력치·병력·물자·얼굴). 국가 판과 같은 조회다.
  const nationView = useQuery({
    ...trpc.nation.get.queryOptions({ worldId, nationId: myNationId ?? 0 }),
    enabled: needs.generals && myNationId !== null,
    staleTime: 15_000,
    retry: retryUnlessClientError,
  });
  // 국가 명령 제안(D-100)의 대상 장수. 개인 칸에는 넘겨받은 장수 목록이 없어 같은 국가 장수 조회에서 고른다.
  const nationGenerals = useMemo(
    () => nationView.data?.generals.map((general) => ({ id: general.id, name: general.name })),
    [nationView.data],
  );
  // 국가별 국력·도시·장수. 순위 화면과 같은 조회다.
  const ranking = useQuery({
    ...trpc.ranking.nations.queryOptions({ worldId, by: 'power' }),
    enabled: needs.nations,
    staleTime: 60_000,
    retry: retryUnlessClientError,
  });
  // 우리와의 관계. 외교실과 같은 조회 키다. 조약을 쓰지 않는 월드는 서버가 거절하고 관계를 적지 않는다.
  const treaties = useInfiniteQuery({
    queryKey: trpc.treaty.list.infiniteQueryKey({ worldId }),
    queryFn: ({ pageParam, signal }) => fetchTreatyPage(worldId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: needs.nations && myNationId !== null,
    retry: false,
  });
  const treatyTargets = treaties.data?.pages[0]?.targets;
  // 등용 후보 재야 장수 (INT-26). 등용 인자 화면을 열면 받는다. 국가 칸에는 등용 명령이 없다.
  const recruitQuery = useQuery({
    ...trpc.commands.recruitCandidates.queryOptions({ worldId }),
    enabled: needs.recruits,
    staleTime: 15_000,
    retry: retryUnlessClientError,
  });
  // 장수 따라 임관의 대상 장수. 인자 화면을 열면 받는다.
  const hostQuery = useQuery({
    ...trpc.commands.joinCandidates.queryOptions({ worldId }),
    enabled: needs.hosts,
    staleTime: 15_000,
    retry: retryUnlessClientError,
  });
  // 내 부곡 (늘 켠 규칙의 병력 정본, 결정 19). 개인 예턴의 모병, 훈련, 사기 인자 화면에서 부곡을 고른다.
  const campaign = useQuery({
    ...trpc.campaign.get.queryOptions({ worldId }),
    enabled: source.walletKind === 'general',
    staleTime: 15_000,
    retry: false,
  });
  // 국가 예턴의 배속은 같은 국가의 다른 장수 부곡도 고른다(campaign.nationUnits). 개인 칸은 내 부곡만 쓴다.
  const nationUnits = useNationUnits(worldId, source.walletKind === 'nation' && myNationId !== null);
  const ownUnits = useMemo(
    () => campaign.data?.units.map((unit) => ({ id: unit.id, troops: unit.troops, crewType: unit.crewType })),
    [campaign.data],
  );
  const campaignUnits = source.walletKind === 'nation' ? nationUnits : ownUnits;
  const gameDate = summary.data?.gameDate;

  const recruits = useMemo((): RecruitChoices => {
    const data = recruitQuery.data;
    if (data)
      return {
        list: data.map((candidate) => ({
          id: candidate.id,
          name: candidate.name,
          portraitId: candidate.portraitId,
          isHuman: candidate.isHuman,
          cityName: candidate.cityName ?? undefined,
          nationName: candidate.nationName ?? undefined,
        })),
        note: null,
      };
    return {
      list: [],
      note: recruitQuery.isError
        ? '등용 후보를 불러오지 못했습니다. 화면을 닫았다가 다시 여세요.'
        : '등용 후보를 불러오는 중입니다.',
    };
  }, [recruitQuery.data, recruitQuery.isError]);

  const hosts = useMemo(
    (): RecruitChoices => ({
      list: hostQuery.data ?? [],
      note: hostQuery.data
        ? null
        : hostQuery.isError
          ? '임관할 장수를 불러오지 못했습니다. 화면을 닫았다가 다시 여세요.'
          : '임관할 장수를 불러오는 중입니다.',
    }),
    [hostQuery.data, hostQuery.isError],
  );

  const argContext = useMemo((): ArgContext => {
    const general = home.data?.general;
    const nation = home.data?.nation;
    const city = home.data?.city;
    const cityName = (key: number) => map.data?.cities.find((c) => c.key === key)?.name;
    const members = nationView.data?.generals.filter(isDetailedGeneral).map((g) => {
      const army = 'commandedArmy' in g ? g.commandedArmy : undefined;
      return {
        id: g.id,
        name: g.name,
        portraitId: g.portraitId,
        cityName: cityName(g.cityKey),
        leadership: g.leadership,
        strength: g.strength,
        intel: g.intel,
        gold: g.gold,
        rice: g.rice,
        crew: army ? army.troops : g.crew,
        train: army ? army.train : g.train,
        atmos: army ? army.atmos : g.atmos,
      };
    });
    return {
      map: map.data,
      here: general?.cityKey ?? null,
      ownNationId: general?.nationId ?? null,
      wallet: general ? { gold: general.gold, rice: general.rice } : undefined,
      walletKind: source.walletKind,
      treasury: nation && isMemberNation(nation) ? { gold: nation.gold, rice: nation.rice } : undefined,
      unitSet: rules.data?.unitSet,
      recruitment: needsRecruitmentRefresh ? undefined : recruitment,
      me: general
        ? {
            id: general.id,
            leadership: general.leadership,
            commandLeadership: commandLeadership(
              general.leadership,
              'combatSpecialty' in general ? general.combatSpecialty?.leadershipPercent : undefined,
            ),
            crew: general.crew,
            crewType: general.crewType,
            gold: general.gold,
          }
        : undefined,
      tech: nation && isMemberNation(nation) ? nation.tech : undefined,
      security: city && isDetailedCity(city) ? city.security : undefined,
      members,
      campaignUnits,
      nationFacts: ranking.data
        ? new Map(
            ranking.data.items.map((row) => [
              row.nationId,
              { power: row.power, cities: row.cities, generals: row.generals },
            ]),
          )
        : undefined,
      relations: treatyTargets
        ? new Map(
            treatyTargets.map((target) => [
              target.nation.id,
              relationLabel(target.relation, target.relationEndAt, gameDate),
            ]),
          )
        : undefined,
      recruits,
      hosts,
    };
  }, [
    map.data,
    home.data,
    rules.data?.unitSet,
    needsRecruitmentRefresh,
    recruitment,
    source.walletKind,
    nationView.data,
    ranking.data,
    treatyTargets,
    gameDate,
    recruits,
    hosts,
    campaignUnits,
  ]);
  const names: ArgNames = useMemo(() => {
    // 국가 칸은 넘겨받은 장수 목록, 개인 칸은 받아 둔 등용 후보와 임관 대상에서 장수 이름을 찾는다.
    const people = generals ?? [...recruits.list, ...hosts.list];
    // 후보를 받기 전에도 저장한 칸끼리 이름이 겹치면 가릴 수 있게 칸의 이름을 함께 센다.
    const saved = (server.data?.slots ?? []).flatMap((slot) =>
      slot.targets?.general ? [{ name: slot.targets.general }] : [],
    );
    const labelOf = distinctNames([...people, ...saved]);
    return {
      label: labelOf,
      city: (key: number) => cities.find((c) => c.key === key)?.name,
      nation: (id: number) => nations.find((n) => n.id === id)?.name,
      general: (id: number) => {
        const found = people.find((g) => g.id === id);
        return found && labelOf(found.name);
      },
      unit: units.name,
      armType: (id: number) => units.armTypes?.[id],
      equipment: equipmentName(equipment),
    };
  }, [cities, nations, generals, units, equipment, recruits, hosts, server.data]);
  // 서버 칸이 실은 대상 이름. 칸을 당기거나 밀어도 같은 명령·인자면 같은 이름을 쓴다.
  const slotTargets = useMemo(() => {
    const byKey = new Map<string, SlotTargets>();
    for (const slot of server.data?.slots ?? []) if (slot.targets) byKey.set(turnKey(toTurn(slot)), slot.targets);
    return byKey;
  }, [server.data]);

  // 같은 명령·인자는 사전 검사를 한 번만 묻는다. 휴식은 묻지 않는다.
  // 읽기 전용 칸은 내 상태로 검사할 수 없으므로 묻지 않는다.
  const distinct = useMemo(() => {
    const seen = new Map<string, Turn>();
    if (readOnly === null)
      for (const turn of turns ?? []) if (turn.explicit && turn.commandKey !== 'rest') seen.set(turnKey(turn), turn);
    return [...seen.entries()];
  }, [turns, readOnly]);
  const prechecks = useQueries({
    queries: distinct.map(([, turn]) => {
      const check = source.precheck(turn);
      return {
        queryKey: check.queryKey,
        queryFn: check.queryFn,
        select: check.select,
        staleTime: 15_000,
        retry: retryUnlessClientError,
      };
    }),
  });
  const precheckByKey = new Map<string, PrecheckResult>();
  distinct.forEach(([key], i) => {
    const query = prechecks[i];
    if (!query) return;
    if (query.data) precheckByKey.set(key, query.data);
    else if (query.isError)
      precheckByKey.set(key, {
        ok: 'error',
        message:
          errorCode(query.error) === 'BAD_REQUEST' ? '명령이나 고른 값이 맞지 않습니다.' : '검사하지 못했습니다.',
      });
  });

  // 남의 직책 칸은 그 직책자의 다음 턴 시각(감찰 조회)을 받았을 때만 시:분을 센다. 연월은 세지 않는다 (INT-25).
  const times30: SlotTime[] = source.timed
    ? slotTimes(slotCount, summary.data, home.data?.general.nextTurnTick, home.data?.nextTurnAt)
    : source.nextTurnAt !== undefined
      ? slotTimes(slotCount, summary.data, undefined, source.nextTurnAt)
      : Array.from({ length: slotCount }, () => ({ date: null, time: null, iso: null }));

  const focusRow = (i: number) => {
    const next = Math.max(0, Math.min(slotCount - 1, i));
    setFocus(next);
    rowRefs.current[next]?.focus();
  };

  const toggle = (i: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  const addRange = (from: number, to: number) => setSelected((prev) => new Set([...prev, ...rangeBetween(from, to)]));

  const onRowClick = (event: MouseEvent, i: number) => {
    if (event.shiftKey && anchor !== null) addRange(anchor, i);
    else {
      toggle(i);
      setAnchor(i);
    }
    setFocus(i);
  };

  const onGridKey = (event: KeyboardEvent<HTMLTableElement>) => {
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault();
      const next = key === 'ArrowDown' ? focus + 1 : key === 'ArrowUp' ? focus - 1 : key === 'Home' ? 0 : slotCount - 1;
      const clamped = Math.max(0, Math.min(slotCount - 1, next));
      if (event.shiftKey) addRange(anchor ?? focus, clamped);
      focusRow(clamped);
    } else if (key === ' ') {
      event.preventDefault();
      toggle(focus);
      setAnchor(focus);
    } else if (key === 'Enter') {
      event.preventDefault();
      if (picked.size === 0) setSelected(new Set([focus]));
      focusRef.current?.focus();
    } else if (key === 'Escape' && picked.size > 0) {
      // 고른 칸을 푸는 데 쓴 Esc다. 창까지 닫지 않는다.
      event.preventDefault();
      setSelected(new Set());
    }
  };

  const busyReason = ended
    ? ENDED_REASON
    : state.saving
      ? '저장하는 중입니다.'
      : pending
        ? '내 편집을 다시 적용할지 위에서 먼저 골라 주세요.'
        : !server.data
          ? '예턴을 불러온 뒤에 고칠 수 있습니다.'
          : null;
  const putBlocked = busyReason ?? (selected.size === 0 ? '칸을 먼저 고르세요.' : null);
  const clearBlocked = busyReason ?? (picked.size === 0 ? '칸을 먼저 고르세요.' : null);
  const shiftN = Number(shiftBy);
  const shiftOk = Number.isInteger(shiftN) && shiftN >= 1 && shiftN <= slotCount - 1;
  const repeat = repeatRange(picked, slotCount);
  const timesN = Number(times);
  const timesOk = Number.isInteger(timesN) && timesN >= 1 && timesN <= slotCount - 1;
  const repeatReason =
    busyReason ??
    (!repeat
      ? `이어진 칸 한 묶음만 고르세요. ${slotCount}번 칸에서 끝나면 반복할 자리가 없습니다.`
      : !timesOk
        ? `반복 횟수는 1~${slotCount - 1}입니다.`
        : null);

  // 띠 밖에서 고른 명령. 감춰진 이전 선택을 덮어쓰지 않도록 비어 있는 첫 칸 하나만 다시 고른 뒤 띠에 넘긴다.
  const [quick, setQuick] = useState<{ request: { key: string; seq: number }; slot: number } | null>(null);
  // 띠에서 넣은 결과나 넣지 못한 까닭. unsaved는 저장하라는 안내라 저장하거나 취소해 편집이 사라지면 함께 지운다.
  const [quickNote, setQuickNote] = useState<{ text: string; unsaved?: true } | null>(null);
  const hasDraft = draft !== null;
  useEffect(() => {
    if (!hasDraft) setQuickNote((now) => (now?.unsaved ? null : now));
  }, [hasDraft]);
  const quickSeen = useRef(pickRequest?.seq);
  useEffect(() => {
    if (!pickRequest || quickSeen.current === pickRequest.seq) return;
    if (!turns && !busyReason) return;
    quickSeen.current = pickRequest.seq;
    const slot = turns?.findIndex((turn) => !turn.explicit) ?? -1;
    const reason = busyReason ?? (slot < 0 ? NO_EMPTY_SLOT : null);
    setQuickNote(reason === null ? null : { text: reason });
    if (reason !== null) {
      setSelected(new Set());
      onPickHeld?.();
      return;
    }
    if (!collapsed) setSelected(new Set([slot]));
    setFocus(slot);
    setQuick({ request: pickRequest, slot });
  }, [pickRequest, turns, busyReason]);
  const onBlocked = () => {
    if (!collapsed) return;
    setQuickNote({ text: busyReason ?? NO_EMPTY_SLOT });
    onPickHeld?.();
  };

  // 판 밖에서(빠른 명령, 감춘 채 누른 띠) 보낸 저장이 실패하거나 다른 곳의 저장과 부딪히면 판을 열고, 판이 보인 뒤 그 안내로 초점을 옮긴다.
  const sentOutside = useRef(false);
  const failureRef = useRef<HTMLDivElement>(null);
  const [showFailure, setShowFailure] = useState(false);
  const failed = pending !== null || state.authLost || notice?.kind === 'error';
  useEffect(() => {
    if (!sentOutside.current || state.saving) return;
    if (notice?.kind === 'saved') sentOutside.current = false;
    if (!failed) return;
    sentOutside.current = false;
    setShowFailure(true);
    onPickHeld?.();
  }, [failed, notice, state.saving]);
  useEffect(() => {
    if (!showFailure || collapsed) return;
    setShowFailure(false);
    failureRef.current?.focus();
  }, [showFailure, collapsed]);

  // 저장하지 않은 편집이 있으면 명령도 편집에만 더한다(save는 편집이 없을 때만 온다). 묻지 않고 함께 저장하지 않는다.
  const onPut = (turn: Turn, save = false) => {
    if (putBlocked) return;
    setQuickNote(null);
    const quickPut = quick && selected.size === 1 && selected.has(quick.slot);
    if (quickPut) setQuick((now) => now && { ...now, slot: -1 });
    // 판이 닫혀 있어 편집이 안 보이면 판을 열어 확인받는다.
    if (draft && (quickPut || collapsed)) {
      setQuickNote({
        text: `${Math.min(...selected) + 1}번 칸에 넣었습니다. 저장하지 않은 편집이 있으니 확인한 뒤 저장해 주세요.`,
        unsaved: true,
      });
      onPickHeld?.();
    }
    const edit = { put: { indices: [...selected].sort((a, b) => a - b), turn } };
    if (save) sentOutside.current = collapsed || Boolean(quickPut);
    if (!(save ? state.editAndSave(edit) : state.edit(edit))) return;
    rememberRecent(turn);
    rowRefs.current[focus]?.focus();
  };
  const onClear = () => {
    if (clearBlocked || !state.edit({ put: { indices: [...picked].sort((a, b) => a - b), turn: EMPTY } })) return;
    setQuickNote(null);
    rowRefs.current[focus]?.focus();
  };

  const edits = draft?.ops.length ?? 0;
  const status: TurnEditorStatus = !turns
    ? state.authLost
      ? { kind: 'authLost' }
      : server.isError
        ? { kind: 'error' }
        : { kind: 'loading' }
    : readOnly !== null
      ? { kind: 'readOnly' }
      : ended
        ? { kind: 'ended' }
        : state.authLost
          ? { kind: 'authLost' }
          : pending
            ? { kind: 'conflict', edits: pending.ops.length }
            : state.saving
              ? { kind: 'saving', edits }
              : edits > 0
                ? { kind: 'unsaved', edits, behind: state.behind, selection: picked.size }
                : { kind: 'saved', behind: state.behind, selection: picked.size };
  // 값이 같으면 다시 올리지 않는다. 사라지면 비워서 바깥이 오래된 상태를 쓰지 않게 한다.
  const statusKey = JSON.stringify(status);
  useEffect(() => {
    if (!report) return;
    report(JSON.parse(statusKey) as TurnEditorStatus);
    return () => report(undefined);
  }, [report, statusKey]);

  if (!turns) {
    if (state.authLost) return <AuthLost />;
    if (server.isError) {
      const code = errorCode(server.error);
      if (code === 'NOT_FOUND')
        return (
          <EmptyState title="이 월드에 내 장수가 없습니다">
            <Link to="/w/$worldId/create" params={{ worldId }}>
              장수 만들기
            </Link>
          </EmptyState>
        );
      if (code === 'BAD_REQUEST') return <EmptyState title="월드를 찾을 수 없습니다" />;
      return <ErrorState title="예턴을 불러오지 못했습니다" onRetry={() => void server.refetch()} />;
    }
    return <LoadingState>예턴을 불러오는 중</LoadingState>;
  }

  const editCount = edits;
  const selectionText = picked.size === 0 ? '없음' : `${describeSelection(picked)}번 칸`;
  const targetLabel = selected.size === 0 ? '고른 칸' : `${describeSelection(selected)}번 칸`;

  if (readOnly !== null)
    return (
      <div className={styles.editor} data-testid="turn-editor" data-readonly="true">
        <div className={styles.saveBar}>
          <p className={styles.saveState} data-testid="readonly-reason">
            읽기 전용: {readOnly}
          </p>
          <NowClock />
        </div>
        <ReadOnlySlots label={source.gridLabel} slots={server.data?.slots ?? []} times={times30} names={names} />
      </div>
    );

  return (
    <div className={styles.editor} data-testid="turn-editor">
      {renderTop?.(state)}
      {argContext.walletKind === 'nation' && argContext.treasury ? (
        <p className={styles.treasury} data-testid="nation-treasury">
          국고 금 <span className="num">{argContext.treasury.gold.toLocaleString('ko-KR')}</span>, 쌀{' '}
          <span className="num">{argContext.treasury.rice.toLocaleString('ko-KR')}</span>
        </p>
      ) : null}
      <div className={styles.saveBar}>
        <p className={styles.saveState} data-testid="draft-state">
          {editCount > 0 ? `저장하지 않은 편집 ${editCount}건` : '저장된 목록'}
        </p>
        <NowClock />
        {draft && !state.saving && !ended ? (
          <button type="button" className={styles.primary} onClick={state.submit}>
            저장
          </button>
        ) : (
          <DisabledReason reason={ended ? ENDED_REASON : state.saving ? '저장하는 중입니다.' : '바꾼 칸이 없습니다.'}>
            저장
          </DisabledReason>
        )}
        {draft ? (
          <button type="button" className={styles.secondary} onClick={state.discard} disabled={state.saving}>
            편집 취소
          </button>
        ) : null}
      </div>

      {ended ? (
        <p className={styles.muted} data-testid="turns-locked">
          {ENDED_REASON}
        </p>
      ) : null}
      <div role="status" className={styles.notice}>
        {state.saving ? '저장하는 중…' : null}
        {notice?.kind === 'saved' ? '저장했습니다.' : null}
        {notice?.kind === 'reapplied' ? '바뀐 예턴에 내 편집을 다시 적용했습니다. 한번 훑어보고 저장해 주세요.' : null}
        {notice?.kind === 'actor'
          ? '장수가 바뀌어 이전 장수의 저장하지 않은 편집은 버렸습니다. 지금 보이는 것은 바뀐 장수의 예턴입니다.'
          : null}
        {state.behind && !pending
          ? '다른 탭에서 저장했거나 턴이 실행되어 예턴이 바뀌었습니다. 저장을 누르면 내 편집을 다시 적용할지 묻습니다.'
          : null}
      </div>
      {quickNote ? (
        <p className={styles.errorText} role="alert" data-testid="quick-note">
          {quickNote.text}
        </p>
      ) : null}
      {failed ? (
        <div ref={failureRef} tabIndex={-1} data-testid="save-failure">
          {notice?.kind === 'error' ? (
            <p className={styles.errorText} role="alert">
              {notice.message}
            </p>
          ) : null}
          {state.authLost ? <AuthLost /> : null}
          {pending ? (
            <div className={styles.alert} role="alert" data-testid="stale-alert">
              <p>다른 곳에서 먼저 바뀌어 최신 목록을 다시 불러왔습니다.</p>
              <p>내 편집 {pending.ops.length}건은 버리지 않고 남겨 두었습니다. 바뀐 예턴에 다시 적용할까요?</p>
              <div className={styles.buttons}>
                <button type="button" className={styles.primary} onClick={state.reapply}>
                  내 편집 다시 적용
                </button>
                <button type="button" className={styles.secondary} onClick={state.discard}>
                  내 편집 버리기
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.selectBar} role="group" aria-label="칸 고르기">
        <span data-testid="selection">선택: {selectionText}</span>
        {picked.size === 0 && selected.size > 0 ? (
          <span className={styles.muted}>명령은 {describeSelection(selected)}번 칸에 들어갑니다.</span>
        ) : null}
        {(['all', 'odd', 'even'] as QuickSelect[]).map((kind) => (
          <button
            key={kind}
            type="button"
            className={styles.chip}
            onClick={() => {
              setSelected(quickSelect(kind, slotCount));
              setAnchor(null);
            }}
          >
            {kind === 'all' ? '전체' : kind === 'odd' ? '홀수 칸' : '짝수 칸'}
          </button>
        ))}
        <button
          type="button"
          className={styles.chip}
          onClick={() => {
            setSelected(new Set());
            setAnchor(null);
          }}
        >
          선택 해제
        </button>
      </div>

      <div className={styles.tableWrap}>
        <table
          className={styles.table}
          role="grid"
          aria-multiselectable="true"
          aria-label={source.gridLabel}
          aria-describedby={helpId}
          onKeyDown={onGridKey}
        >
          <thead>
            <tr>
              <th scope="col" className="num">
                칸
              </th>
              <th scope="col">실행 시기</th>
              <th scope="col">명령</th>
              <th scope="col">사전 검사</th>
            </tr>
          </thead>
          <tbody className={styles.slips}>
            {turns.map((turn, i) => {
              const isSelected = picked.has(i);
              const changed = !!draft && !pending && !!serverTurns && turnKey(serverTurns[i]!) !== turnKey(turn);
              const check = turn.commandKey === 'rest' ? undefined : precheckByKey.get(turnKey(turn));
              const isEmpty = !turn.explicit;
              const isAutoplay = isEmpty && autoplay?.slots.includes(i);
              const args = describeArgs(turn.args, withTargets(names, slotTargets.get(turnKey(turn))));
              const time = times30[i]!;
              return (
                <tr
                  key={i}
                  ref={(el) => {
                    rowRefs.current[i] = el;
                  }}
                  aria-selected={isSelected}
                  aria-rowindex={i + 2}
                  tabIndex={focus === i ? 0 : -1}
                  className={[styles.row, isSelected ? styles.selected : '', changed ? styles.changed : '']
                    .filter(Boolean)
                    .join(' ')}
                  data-slot={i + 1}
                  data-empty={isEmpty ? 'true' : undefined}
                  data-autoplay={isAutoplay ? 'true' : undefined}
                  onClick={(e) => onRowClick(e, i)}
                  onFocus={() => setFocus(i)}
                >
                  <td className="num" role="gridcell">
                    {i + 1}
                  </td>
                  <td role="gridcell" className={styles.when}>
                    <span>{time.date ?? '—'}</span>
                    {time.time ? <time dateTime={time.iso ?? undefined}>{time.time}</time> : null}
                  </td>
                  <td role="gridcell">
                    {isAutoplay && autoplay ? (
                      <span
                        className={styles.autoplaySlot}
                        title={`자율 행동 종료 ${autoplay.expiresOn.year}년 ${autoplay.expiresOn.month}월${autoplay.expiresAt ? ` (${new Date(autoplay.expiresAt).toLocaleString('ko-KR')})` : ''}`}
                      >
                        (자율 행동)
                      </span>
                    ) : isEmpty ? (
                      <span className={styles.emptySlot} title="빈 칸은 기본 방침대로 실행합니다.">
                        ({emptyLabel.tag}) {emptyLabel.command}
                      </span>
                    ) : (
                      <span className={styles.command}>{commandName(turn.commandKey)}</span>
                    )}
                    {args ? <span className={styles.args}> {args}</span> : null}
                    {changed ? <span className={styles.changedTag}>바뀜</span> : null}
                  </td>
                  <td role="gridcell" className={styles.check}>
                    {check === undefined ? (
                      turn.commandKey === 'rest' ? (
                        <span className={styles.muted}>—</span>
                      ) : (
                        <span className={styles.muted}>검사 중</span>
                      )
                    ) : check.ok === true ? (
                      <span className={styles.ok}>가능</span>
                    ) : (
                      <span className={styles.warn}>경고: {check.message}</span>
                    )}
                    {check && check.ok !== 'error' && check.preview ? (
                      <span className={styles.args}>
                        금 {check.preview.goldCost.toLocaleString()}
                        {check.preview.ownGold ? `, 이 가운데 개인 금 ${check.preview.ownGold.toLocaleString()}` : ''}
                        {check.preview.statScore !== undefined ? `, 능력치 점수 ${check.preview.statScore}` : ''}
                        {check.preview.gain !== undefined ? `, 상승 ${check.preview.gain}` : ''}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p id={helpId} className={styles.help}>
        칸을 누르면 고르고 다시 누르면 풉니다. Shift를 누른 채 누르면 그 사이를 모두 고릅니다. 키보드는 위아래 화살표로
        옮기고 Space로 고르며 Enter로 명령 띠의 첫 패에 갑니다. 경고가 있어도 저장되며 실행할 때 다시 검사합니다.
      </p>

      {/* 바꿀 수 있는 개인 30칸에서만 보인다. 끝난 판·읽기 전용 칸의 사유 안내와 겹치지 않는다. */}
      {source.timed && !ended && readOnly === null && home.data?.general.nationId === null ? (
        <RoninNote commands={commandList} />
      ) : null}

      {placePicker(
        commands.isError ? (
          <ErrorState title="명령 목록을 불러오지 못했습니다" onRetry={() => void commands.refetch()} />
        ) : (
          <CommandPicker
            equipment={equipment}
            role={bandRole(home.data?.general)}
            commands={commandList}
            cities={cities}
            nations={nations}
            selectedCityKey={selectedCityKey}
            generals={generals}
            defaultCrewType={home.data?.general.crewType}
            units={units}
            unitNote={unitNote}
            recruitment={
              recruitment?.cityKey != null
                ? {
                    city: cities.find(({ key }) => key === (city?.key ?? recruitment.cityKey))?.name ?? '현재 도시',
                  }
                : undefined
            }
            blockedReason={putBlocked}
            targetLabel={targetLabel}
            focusRef={focusRef}
            onPut={onPut}
            onSave={draft ? undefined : (turn) => onPut(turn, true)}
            scene={scene}
            cityChoicesFor={cityChoicesFor}
            precheck={source.precheck}
            argContext={argContext}
            onNeed={onNeed}
            pickRequest={quick?.request}
            onBlocked={onBlocked}
            recent={
              <RecentRow
                recent={recent}
                commands={commandList}
                commandName={commandName}
                names={names}
                blockedReason={putBlocked}
                onPut={onPut}
              />
            }
          />
        ),
        pickerTarget,
      )}

      {source.timed && !ended && readOnly === null && myNationId !== null ? (
        <NationProposal
          worldId={worldId}
          render={(commands, propose, proposalUnits) => (
            <CommandPicker
              commands={commands}
              cities={cities}
              nations={nations}
              selectedCityKey={selectedCityKey}
              generals={nationGenerals}
              defaultCrewType={home.data?.general.crewType}
              units={units}
              unitNote={unitNote}
              blockedReason={null}
              targetLabel="국가 예턴"
              onPut={() => {}}
              cityChoicesFor={cityChoicesFor}
              argContext={{ ...argContext, campaignUnits: proposalUnits }}
              onNeed={onNeed}
              propose={propose}
              scene={scene}
            />
          )}
        />
      ) : null}

      <div className={styles.editBar} role="group" aria-label="칸 옮기기와 반복">
        {clearBlocked ? (
          <DisabledReason reason={clearBlocked}>고른 칸 비우기</DisabledReason>
        ) : (
          <button
            type="button"
            className={styles.secondary}
            title="고른 칸을 빈 칸으로 되돌립니다. 빈 칸은 기본 방침대로 실행합니다"
            onClick={onClear}
          >
            고른 칸 비우기
          </button>
        )}
        <label className={styles.inline}>
          <span>칸 수</span>
          <input
            type="number"
            className="num"
            min={1}
            max={slotCount - 1}
            value={shiftBy}
            onChange={(e) => setShiftBy(e.target.value)}
          />
        </label>
        {busyReason || !shiftOk ? (
          <>
            <DisabledReason reason={busyReason ?? `칸 수는 1~${slotCount - 1}입니다.`}>당기기</DisabledReason>
            <DisabledReason reason={busyReason ?? `칸 수는 1~${slotCount - 1}입니다.`}>밀기</DisabledReason>
          </>
        ) : (
          <>
            <button
              type="button"
              className={styles.secondary}
              title="모든 칸을 앞으로 당기고 끝을 빈 칸으로 채웁니다"
              onClick={() => state.edit({ shift: -shiftN })}
            >
              당기기
            </button>
            <button
              type="button"
              className={styles.secondary}
              title="모든 칸을 뒤로 밀고 앞을 빈 칸으로 채웁니다"
              onClick={() => state.edit({ shift: shiftN })}
            >
              밀기
            </button>
          </>
        )}
        <label className={styles.inline}>
          <span>반복 횟수</span>
          <input
            type="number"
            className="num"
            min={1}
            max={slotCount - 1}
            value={times}
            onChange={(e) => setTimes(e.target.value)}
          />
        </label>
        {repeatReason || !repeat ? (
          <DisabledReason reason={repeatReason ?? ''}>고른 구간 반복</DisabledReason>
        ) : (
          <button
            type="button"
            className={styles.secondary}
            title="고른 구간을 바로 뒤에 횟수만큼 이어 붙입니다"
            onClick={() => state.edit({ repeat: { ...repeat, times: timesN } })}
          >
            고른 구간 반복
          </button>
        )}
      </div>
    </div>
  );
}

// 남의 직책 칸(T2-06). 명령 이름은 서버가 칸에 실어 준 것을 쓴다. 내 직책이 못 쓰는 명령도 이름이 보인다.
function ReadOnlySlots({
  label,
  slots,
  times,
  names,
}: {
  label: string;
  slots: DisplaySlot[];
  times: SlotTime[];
  names: ArgNames;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table} aria-label={label}>
        <thead>
          <tr>
            <th scope="col" className="num">
              칸
            </th>
            <th scope="col">실행 시기</th>
            <th scope="col">명령</th>
          </tr>
        </thead>
        <tbody className={styles.slips}>
          {slots.map((slot, i) => {
            const args = describeArgs(toTurn(slot).args, withTargets(names, slot.targets));
            const time = times[i];
            return (
              <tr key={i} className={styles.row} data-slot={i + 1}>
                <td className="num">{i + 1}</td>
                <td className={styles.when}>
                  {time?.date || !time?.time ? <span>{time?.date ?? '—'}</span> : null}
                  {time?.time ? <time dateTime={time.iso ?? undefined}>{time.time}</time> : null}
                </td>
                <td>
                  <span className={styles.command}>{slot.name}</span>
                  {args ? <span className={styles.args}> {args}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 예턴 표 머리의 지금 시각 시:분:초 (원작 예턴 편집기의 시계). 칸의 실행 시각과 같은 기준(이 기기 시계)으로 적는다.
// 1초마다 이 부품만 다시 그린다. 화면 낭독기가 매초 읽지 않도록 알림 영역으로 두지 않는다.
function NowClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <span
      className={styles.clock}
      data-testid="turn-clock"
      title="이 기기의 지금 시각입니다. 칸의 실행 시각과 같은 기준입니다."
    >
      현재{' '}
      <time dateTime={now.toISOString()}>
        {pad(now.getHours())}:{pad(now.getMinutes())}:{pad(now.getSeconds())}
      </time>
    </span>
  );
}

// 최근 넣은 명령 줄 (원작 최근 실행, INT-25). 지금 명령 목록에 있는 것만 보이고, 누르면 고른 칸에 같은 넣기 경로로 넣는다.
// 한 줄로 두고 넘치면 줄 안에서 옆으로 민다. 예턴 칸 아래 명령 고르기 안에 있어 첫 화면 칸 수를 줄이지 않는다.
function RecentRow({
  recent,
  commands,
  commandName,
  names,
  blockedReason,
  onPut,
}: {
  recent: readonly RecentCommand[];
  commands: readonly CommandInfo[];
  commandName: (key: string) => string;
  names: ArgNames;
  blockedReason: string | null;
  onPut: (turn: Turn) => void;
}) {
  const shown = recent.filter((item) => commands.some((command) => command.key === item.commandKey));
  if (shown.length === 0) return null;
  return (
    <div className={styles.recent} role="group" aria-label="최근 넣은 명령" data-recent>
      <span className={styles.recentLabel}>최근</span>
      <div className={styles.recentList}>
        {shown.map((item) => {
          const summary = [commandName(item.commandKey), describeArgs(item.args, names)].filter(Boolean).join(', ');
          const key = turnKey({ ...item, explicit: true });
          return blockedReason ? (
            <DisabledReason key={key} reason={blockedReason}>
              <span className={styles.recentText}>{summary}</span>
            </DisabledReason>
          ) : (
            <button
              key={key}
              type="button"
              className={`${styles.chip} ${styles.recentItem}`}
              aria-label={`${summary} 다시 넣기`}
              title={summary}
              onClick={() => onPut({ commandKey: item.commandKey, args: { ...item.args }, explicit: true })}
            >
              <span className={styles.recentText}>{summary}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 갓 만든 재야 장수가 첫 명령을 고를 수 있게 국가에 들어가거나 세력을 일으키는 명령을 알려 준다.
// 이름은 서버 명령 목록에 실제로 있는 것만 적는다. 다른 명령이 재야에게 막히는지는 사전 검사가 알려 준다.
const RONIN_COMMANDS = [['join', 'join_random'], ['uprising']] as const;
function RoninNote({ commands }: { commands: readonly CommandInfo[] }) {
  const names = RONIN_COMMANDS.map((keys) =>
    keys.flatMap((key) => commands.find((command) => command.key === key)?.name ?? []).map((name) => `'${name}'`),
  );
  const [join, rise] = names;
  if (!join?.length && !rise?.length) return null;
  return (
    <p className={styles.help}>
      재야 장수입니다.
      {join?.length ? ` 국가에 들어가는 명령은 ${join.join(', ')}입니다.` : ''}
      {rise?.length ? ` 세력을 일으키는 명령은 ${rise.join(', ')}입니다. 거병한 뒤 사람을 모아 건국합니다.` : ''}
    </p>
  );
}

// 국가 명령 제안(상신, D-100). 직위로 직접 넣을 수 없는 국가 명령을 같은 국가의 군주와 수뇌에게 올린다.
// 받은 쪽이 제안함에서 국가 예턴 칸을 정해 승인하면 그 칸에 들어간다. 제안할 명령이 없으면 그리지 않는다.
// 펼쳤을 때만 명령 고르기를 그린다. 접힌 동안 명령 고르기 영역이 둘로 보이지 않게 한다.
export function NationProposal({
  worldId,
  render,
}: {
  worldId: string;
  render: (
    commands: CommandInfo[],
    propose: { to: string; onPropose: (turn: Turn, note: string) => void },
    // 국가 배속 상신의 대상 부곡. 펼쳤을 때만 받는다.
    units: readonly CampaignUnitChoice[] | undefined,
  ) => ReactNode;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const units = useNationUnits(worldId, open);
  const commands = useQuery({ ...trpc.proposals.commands.queryOptions({ worldId }), retry: false, staleTime: 60_000 });
  const create = useMutation({
    ...trpc.proposals.create.mutationOptions(),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: trpc.proposals.pathKey() }),
  });
  const list: CommandInfo[] = useMemo(() => commands.data ?? [], [commands.data]);
  if (list.length === 0) return null;
  return (
    <details
      className={styles.proposal}
      data-testid="nation-proposal"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        국가 명령 제안 <span className="num">{list.length}</span>
      </summary>
      <p className={styles.help}>
        내 직위로 넣을 수 없는 국가 명령을 군주와 수뇌에게 올립니다. 제안함에서 승인을 받으면 국가 예턴에 들어갑니다.
      </p>
      {open
        ? render(
            list,
            {
              to: '군주와 수뇌',
              onPropose: (turn, note) => {
                setSent(null);
                create.mutate(
                  { worldId, commandKey: turn.commandKey, args: turn.args, ...(note ? { note } : {}) },
                  { onSuccess: () => setSent(commands.data?.find((c) => c.key === turn.commandKey)?.name ?? '명령') },
                );
              },
            },
            units,
          )
        : null}
      {create.isPending ? <p role="status">제안을 보내는 중입니다.</p> : null}
      {sent && !create.isPending ? (
        <p role="status">{sent} 제안을 올렸습니다. 어떻게 됐는지는 제안함에 나옵니다.</p>
      ) : null}
      {create.isError ? (
        <p role="alert">{serverMessage(create.error) ?? '제안을 보내지 못했습니다. 잠시 뒤 다시 올려 주세요.'}</p>
      ) : null}
    </details>
  );
}

// 같은 국가 부곡(campaign.nationUnits). 국가 배속 명령의 부곡 칸 선택지다. 소유 장수와 행군 중인지를 함께 보인다.
function useNationUnits(worldId: string, enabled: boolean): CampaignUnitChoice[] | undefined {
  const trpc = useTRPC();
  const query = useQuery({
    ...trpc.campaign.nationUnits.queryOptions({ worldId }),
    enabled,
    staleTime: 15_000,
    retry: false,
  });
  return useMemo(
    () =>
      query.data?.map((unit) => ({
        id: unit.id,
        troops: unit.troops,
        crewType: unit.crewType,
        ownerName: unit.ownerName,
        marching: unit.supply,
      })),
    [query.data],
  );
}
