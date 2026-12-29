// 지도 바탕 게임 화면(INT-29, D-093, D-122). 성 전경이나 전체 지도가 화면을 가득 채우고 판은 가장자리에만 뜬다.
// - 왼쪽 위: 상태 띠와 장수 목록. 얼굴을 누르면 그 장수가 있는 곳으로 간다. 그 아래 '예턴'이 왼쪽 서랍을 연다.
// - 위 가운데: 지금 보는 성. 오른쪽 위: 둥근 메뉴 다섯(장수, 휘하, 국가, 전체, 서신). 나머지 메뉴는 '전체'에 접는다.
// - 왼쪽 아래: 기록. 오른쪽 아래: 전체 지도와 형세 단추, 축소 지도. 가운데 아래: 직위별 명령 띠(성 화면만).
// 게임 화면은 이것 하나다(D-131). D-106: 첫 화면은 내 성이고, 전체 지도에서는 예턴을 보기만 한다.
import { Link, useLocation, useNavigate, useSearch } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { displayName } from '../game/names';
import { AdvicePanel } from '../advice/AdvicePanel';
import { formatRemaining, useTurnCountdown } from '../game/countdown';
import { errorCode } from '../game/errors';
import { NoGeneral, QueryError } from '../game/QueryState';
import { useHome, useWorldId, useWorldMap, useWorldSummary } from '../game/queries';
import { topbarStatus } from '../game/worldWatch';
import { useEquipment } from '../equipment/useEquipment';
import { bureauName } from '../governance/governanceModel';
import { AccountLinks } from '../layout/AccountLinks';
import { CityInfo } from '../main/CityInfo';
import { GeneralInfo } from '../main/GeneralInfo';
import { MainRecords } from '../main/MainRecords';
import { RealmPanel } from './RealmPanel';
import { NationInfo } from '../main/NationInfo';
import { SeasonResult } from '../main/SeasonResult';
import { MapLegend, WorldMap } from '../main/WorldMap';
import { useAuthority } from '../messages/authority';
import { unreadBadges, unreadNote, unreadTotal } from '../messages/merge';
import { useUnread } from '../messages/queries';
import { CampaignPanel } from '../personnel/CampaignPanel';
import { RetinueOrdersPanel } from '../personnel/RetinueOrdersPanel';
import { PolicyBar } from '../policy/PolicyBar';
import { useRealtimeStatus } from '../realtime/RealtimeContext';
import { TurnEditor, type TurnEditorStatus } from '../turns/TurnEditor';
import { turnStatusBadge, turnStatusText } from '../turns/turnStatus';
import { useTRPC } from '../trpc';
import { EmptyState, LoadingState } from '../ui/States';
import { StageIcon } from '../ui/GameIcon';
import { hanImage } from '../ui/kit';
import { SchematicMap } from '../main/SchematicMap';
import { cityConditions, seasonOf } from './cityConditions';
import { asSiteKind, cityGrade, stageArt } from './cityLand';
import { CampScene, CityScene } from './CityScene';
import type { DistrictKey } from './cityPictures';
import { CastleWindow } from './CastleWindow';
import { DraftBridge, reserveInDraft, type LandTurn } from './LotWindow';
import { reserveScale, type ScaleCommand } from './nationScale';
import { usePersonnelApi } from '../personnel/contract';
import type { TurnDraftState } from '../turns/useTurnDraft';
import { TurnPeek } from './TurnPeek';
import { LogCard } from './StageCards';
import { CityStrip, GeneralRail, Medals, QuickCommands, StatusStrip, type RailGeneral } from './StageHud';
import { useInboxCount } from '../inbox/useInboxCount';
import { bandRole } from '../turns/commandBand';
import { SanctionNotice } from '../sanction/SanctionNotice';
import { editsTurns, pagePath, pageTone, type WindowTone } from './stageWindow';
import { StageMenu } from './StageMenu';
import { StageNotices } from './StageNotices';
import { useStageSound } from './stageSound';
import { WorldProgress } from './WorldProgress';
import styles from './MapStage.module.css';

type Panel = 'season' | 'realm' | 'general' | 'retinue' | 'city' | 'nation' | 'records';
const PANELS: ReadonlyArray<{ key: Panel; label: string; title: string; icon: string; tone: WindowTone }> = [
  // 끝난 판의 결과(T1-27). 끝난 월드에서만 연다.
  { key: 'season', label: '결과', title: '기수 결과', icon: 'icon-records', tone: 'info' },
  // 천하 형세: 전체 지도 모드의 판(세력 견주기). INT-29 모드 나누기.
  { key: 'realm', label: '형세', title: '천하 형세', icon: 'icon-ranking', tone: 'info' },
  { key: 'general', label: '장수', title: '내 장수', icon: 'icon-affairs', tone: 'self' },
  // 내 장수가 연 부(府): 휘하와 부곡과 장수 지시(INT-29 남은 것 "휘하와 부곡 목록"). 전용 화면(/campaign)과 같은 부품을 쓴다.
  // 이름은 직위·관직에 따라 대장군부·표기장군부·승상부 등, 부를 열지 않는 장수는 휘하다(bureauName).
  { key: 'retinue', label: '휘하', title: '휘하', icon: 'icon-retinue', tone: 'self' },
  { key: 'city', label: '도시', title: '도시', icon: 'icon-inspection', tone: 'info' },
  { key: 'nation', label: '국가', title: '국가', icon: 'icon-nation', tone: 'realm' },
  { key: 'records', label: '기록', title: '기록', icon: 'icon-records', tone: 'info' },
];

/** 메뉴 그림(D-122). 그림이 없으면 이름만 보인다. */
function Thing({ name, size = 40 }: { name: string; size?: number }) {
  const src = hanImage(name);
  return src ? <img src={src} alt="" width={size} height={size} className={styles.thing} /> : null;
}

// 좁은 세로 창만 아래 서랍을 쓴다. 휴대폰·태블릿은 가로로 플레이한다(사용자 2026-11-15 "휴대폰 가로모드로", "A안 양손 서랍").
const NARROW = '(max-width: 899px) and (orientation: portrait)';
const matches = (query: string) => typeof window !== 'undefined' && window.matchMedia?.(query).matches === true;
const isNarrow = () => matches(NARROW);

// 화면 폭이 바뀌면(회전, 창 크기) 데스크톱 배치와 모바일 서랍을 오간다.
function useNarrow() {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    const query = window.matchMedia?.(NARROW);
    if (!query) return;
    const onChange = () => setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

// Esc를 누른 자리가 글을 쓰는 칸인지. 창을 바로 닫으면 쓰던 글이 사라질 수 있다.
const TYPING =
  'textarea, select, [contenteditable="true"], input:not([type="radio"], [type="checkbox"], [type="button"])';

/** children은 지금 주소의 화면이다. 게임 화면 주소면 아무것도 그리지 않는다. */
export function MapStage({ children }: { children?: ReactNode }) {
  const worldId = useWorldId();
  const { hash, pathname } = useLocation();
  // 게임 화면이 아닌 주소(외교, 기록 따위)는 성 위에 창으로 뜬다. 창이 떠 있는 동안 고른 도시는 그대로 기억한다.
  const page = pagePath(pathname, worldId);
  const search: { city?: number } = useSearch({ strict: false });
  const lastCity = useRef<number | undefined>(undefined);
  // 창 주소로 바로 들어왔으면(새로고침) 그 주소가 실어 온 도시부터 기억한다.
  if (page === null) lastCity.current = search.city;
  else lastCity.current ??= search.city;
  const selected = lastCity.current;
  const navigate = useNavigate({ from: '/w/$worldId/' });
  // 게임 화면으로 돌아간다. 고른 도시가 있으면 주소에 남긴다.
  const goTo = useCallback(
    (key: number | undefined, replace = true) =>
      void navigate({
        to: '/w/$worldId',
        params: { worldId },
        search: key === undefined ? {} : { city: key },
        replace,
        resetScroll: false,
      }),
    [navigate, worldId],
  );
  const leavePage = useCallback(() => {
    if (page !== null) goTo(lastCity.current, false);
  }, [goTo, page]);
  const summary = useWorldSummary(worldId);
  // 열어 둔 동안 1분마다 다시 받아 접속 장수를 갱신한다.
  const home = useHome(worldId, true);
  const map = useWorldMap(worldId);
  const trpc = useTRPC();
  // 휘하 판 이름(조정 직위·장군 관직이면 그 부). 황실 자료를 못 읽으면 휘하.
  const governance = useQuery({ ...trpc.governance.get.queryOptions({ worldId }), retry: false });
  const bureau = bureauName(governance.data, home.data?.general.courtTitle);
  const labelOf = (item: (typeof PANELS)[number]) => (item.key === 'retinue' ? bureau : item.label);
  const titleOf = (item: (typeof PANELS)[number]) => (item.key === 'retinue' ? bureau : item.title);
  const equipment = useEquipment(worldId, home.data?.general.id);
  const authority = useAuthority(worldId);
  const unread = useUnread(worldId);
  const inbox = useInboxCount(worldId);
  const unreadCounts = authority.ready ? unread.data : undefined;
  const sound = useStageSound();
  const narrow = useNarrow();

  // 큰 판은 모두 닫고 연다. 늘 보이는 것은 가장자리의 작은 판뿐이다. 끝난 판이면 결과를 먼저 보인다.
  const [panel, setPanel] = useState<Panel | null>(null);
  const ended = summary.data?.status === 'ENDED';
  useEffect(() => {
    if (ended) setPanel((open) => open ?? 'season');
  }, [ended]);
  // 도시 판이 보일 성을 따로 정했을 때의 번호. 없으면 지도에서 고른 성을 보인다.
  const [infoCity, setInfoCity] = useState<number | null>(null);
  // 다른 화면의 '예턴' 메뉴는 #main-commands로 온다. 예턴 서랍을 연 채 시작한다.
  const [turnsOpen, setTurnsOpen] = useState(false);
  const [turnStatus, setTurnStatus] = useState<TurnEditorStatus | null>(null);
  const turnStatusId = useId();
  const realtime = useRealtimeStatus();
  const [menuOpen, setMenuOpen] = useState(false);
  const [sheetFull, setSheetFull] = useState(false);
  // 성 도면(D-123): 구역 나무패를 누르면 연다. 건설과 철거는 예턴 편집기와 같은 초안에 넣는다(D-107).
  const [district, setDistrict] = useState<DistrictKey | null>(null);
  // 성 화면(첫 화면)과 전체 지도(D-106). 전체 지도로 가면 천하 형세 판을 연다.
  const [view, setView] = useState<'city' | 'overview'>('city');
  const switchView = useCallback(
    (next: 'city' | 'overview') => {
      sound.play('tap');
      setView(next);
      // 전체 지도는 지도를 보는 화면이라 판을 모두 닫고 연다(사용자 2026-11-15 "전체지도가 안보인다?"). 판은 왼쪽 단추로 다시 연다.
      setDistrict(null);
      if (next === 'overview') {
        setPanel(null);
        setTurnsOpen(false);
      }
      leavePage();
    },
    [leavePage, sound],
  );
  const draftRef = useRef<TurnDraftState | null>(null);
  // 명령 띠 자리(성 화면 맨 아래). 자리가 생긴 뒤 예턴 편집기가 띠를 이리로 옮겨 그린다.
  const [bandSlot, setBandSlot] = useState<HTMLDivElement | null>(null);
  const [focusBand, setFocusBand] = useState(false);
  useEffect(() => {
    if (!focusBand || !bandSlot) return;
    const frame = requestAnimationFrame(() => {
      bandSlot.querySelector<HTMLElement>('button:not([disabled])')?.focus();
      setFocusBand(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusBand, bandSlot]);
  // 내 장수를 고르면 자주 쓰는 명령이 화면 위에 둥글게 뜬다. 고른 명령은 명령 띠가 이어받는다.
  const [quick, setQuick] = useState(false);
  const [pick, setPick] = useState<{ key: string; seq: number } | null>(null);
  // 얼굴을 누르면 지도가 그 장수에게 날아간다. seq는 같은 곳을 다시 눌러도 다시 날게 한다.
  const [fly, setFly] = useState<{ key: number; seq: number } | null>(null);
  const drag = useRef<number | null>(null);
  // 창 자리는 하나라 주소로 창이 열리면 열려 있던 판은 닫는다. 주소 끝표(#main-commands)로 오면 예턴을 연다.
  useEffect(() => {
    if (page !== null) {
      setPanel(null);
      setTurnsOpen(false);
      setMenuOpen(false);
      setDistrict(null);
      setQuick(false);
      if (editsTurns(page)) setView('city');
    } else if (hash === 'main-commands' || hash === 'main-records' || hash === 'overview') {
      setTurnsOpen(hash === 'main-commands');
      setPanel(hash === 'main-records' ? 'records' : null);
      setDistrict(null);
      if (hash !== 'overview') return;
      // 도시 창의 '지도에서 보기'. 전체 지도를 열고 그 도시로 간다.
      setView('overview');
      const key = lastCity.current;
      if (key !== undefined) setFly((old) => ({ key, seq: (old?.seq ?? 0) + 1 }));
    }
  }, [hash, page, pathname]);

  // 어느 길로든 창이 열리면 전체 메뉴와 자주 쓰는 명령은 접는다. 메뉴는 창보다 위에 떠서 새 창을 가린다.
  useEffect(() => {
    if (page === null && panel === null && !turnsOpen && district === null) return;
    setMenuOpen(false);
    setQuick(false);
  }, [district, page, panel, turnsOpen]);

  // 창 자리는 하나다. 정보 창과 예턴 창이 같은 자리를 쓰고 한 번에 하나만 열린다. 나머지 판은 움직이지 않는다.
  const openPanel = useCallback(
    (key: Panel | null, cityKey?: number | null) => {
      const next = key === null || (panel === key && (cityKey === undefined || cityKey === infoCity)) ? null : key;
      sound.play(next ? 'open' : 'close');
      setPanel(next);
      setInfoCity(cityKey ?? null);
      if (next !== null) {
        setTurnsOpen(false);
        setDistrict(null);
      }
      setSheetFull(false);
      leavePage();
    },
    [infoCity, leavePage, panel, sound],
  );
  // 빠른 명령을 바로 저장하지 못했다. 까닭과 고를 칸이 보이도록 예턴 판을 연다. 전체 지도에서는 편집기가 안 보이니 성으로 간다.
  const showTurns = useCallback(() => {
    setView('city');
    setTurnsOpen(true);
    setPanel(null);
    setDistrict(null);
  }, []);
  const toggleTurns = useCallback(() => {
    sound.play(turnsOpen ? 'close' : 'open');
    setTurnsOpen(!turnsOpen);
    setPanel(null);
    setDistrict(null);
    setSheetFull(false);
    leavePage();
  }, [leavePage, sound, turnsOpen]);
  // 증축, 감축(INT-30, D-109)은 국가 예턴 연속 다섯 칸에 넣는다. 넣은 뒤 국가 예턴과 성 정보를 다시 읽는다.
  const personnelApi = usePersonnelApi();
  const queryClient = useQueryClient();
  const reserveScaleHere = useCallback(
    async (command: ScaleCommand) => {
      const cityKey = home.data?.land?.cityKey;
      if (cityKey === undefined) return { ok: false as const, message: '이 도시 정보를 아직 불러오지 못했습니다.' };
      const result = await reserveScale(personnelApi, worldId, command, cityKey);
      if (result.ok) void queryClient.invalidateQueries();
      return result;
    },
    [home.data?.land?.cityKey, personnelApi, queryClient, worldId],
  );
  // 성 도면에서 넣은 칸. 도면을 닫고 예턴 창을 열어 그 칸에 초점을 둔다. 저장은 창의 [저장]으로 한다.
  const turnsRef = useRef<HTMLElement>(null);
  const [landed, setLanded] = useState<{ slot: number } | null>(null);
  const reserveLand = useCallback(
    (turn: LandTurn) => {
      const result = reserveInDraft(draftRef.current, turn);
      if (result.ok) {
        showTurns();
        setLanded({ slot: result.slot });
      }
      return result;
    },
    [showTurns],
  );
  useEffect(() => {
    if (landed) turnsRef.current?.querySelector<HTMLElement>(`tr[data-slot="${landed.slot + 1}"]`)?.focus();
  }, [landed]);
  const closeSheet = useCallback(() => {
    sound.play('close');
    if (narrow) {
      setPanel(null);
      setTurnsOpen(false);
    }
    setSheetFull(false);
  }, [narrow, sound]);

  // 전용 화면을 열면(주소로 바로 들어와도) 초점이 그 창으로 가고, 닫으면 연 단추로 돌아온다. 다른 단추를 눌러 닫았으면 그 단추에 둔다.
  const pageRef = useRef<HTMLElement>(null);
  const openedPage = useRef<typeof page>(null);
  useEffect(() => {
    const before = openedPage.current;
    openedPage.current = page;
    if (before === page) return;
    if (page !== null) {
      if (!pageRef.current?.contains(document.activeElement)) pageRef.current?.focus({ preventScroll: true });
    } else if (!document.activeElement || document.activeElement === document.body)
      document.querySelector<HTMLElement>(`[data-medal="${before === 'messages' ? 'messages' : 'menu'}"]`)?.focus();
  }, [page]);

  // Esc는 위에 뜬 것부터 닫는다(메뉴 → 전용 화면 → 모바일 서랍). 데스크톱 판은 닫지 않는다(예턴 편집 중 실수로 닫히지 않게).
  // 창 안의 확인 상자는 스스로 닫는다. 글을 쓰는 칸에서는 먼저 칸에서 나오고 한 번 더 눌러야 창이 닫힌다.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const at = event.target instanceof Element ? event.target : null;
      if (at?.closest('dialog, [role="dialog"], [role="alertdialog"]')) return;
      if (menuOpen) setMenuOpen(false);
      else if (quick) setQuick(false);
      else if (page !== null && at?.matches(TYPING)) pageRef.current?.focus({ preventScroll: true });
      else if (page !== null) leavePage();
      else if (narrow && (panel !== null || turnsOpen)) closeSheet();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, quick, page, leavePage, narrow, panel, turnsOpen, closeSheet]);

  // 지도에서 도시를 고르면 도시 판을 연다. 주소의 city만 바꾸고 화면은 그대로다.
  const selectCity = useCallback(
    (key: number) => {
      goTo(key);
      setPanel('city');
      setInfoCity(null);
      setTurnsOpen(false);
      sound.play('tap');
    },
    [goTo, sound],
  );

  // 서랍 손잡이: 위로 끌면 끝까지, 아래로 끌면 반쯤 → 닫기. 누르기만 하면 반쯤·끝까지를 오간다.
  const onGripDown = (event: PointerEvent<HTMLButtonElement>) => {
    drag.current = event.clientY;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onGripUp = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    drag.current = null;
    if (start === null) return;
    const dy = event.clientY - start;
    if (dy < -40) setSheetFull(true);
    else if (dy > 40) {
      if (sheetFull) setSheetFull(false);
      else closeSheet();
    } else setSheetFull((full) => !full);
  };

  const noGeneral = home.isError && errorCode(home.error) === 'NOT_FOUND';
  const data = home.data;
  const general = data?.general;
  const myCityKey = general?.cityKey ?? null;
  const cityKey = selected ?? myCityKey;
  const cities = map.data?.cities ?? [];
  const nations = map.data?.nations ?? [];
  const nationById = new Map(nations.map((nation) => [nation.id, nation]));
  const cityName = (key: number | null) =>
    key === null ? '—' : (cities.find((city) => city.key === key)?.name ?? String(key));
  const nation = data?.nation ?? null;
  // 성 화면과 성 안 창은 내 도시의 종류, 규모, 이름, 지역만 쓴다. 지도 조회(world.map)는 무거워 늦게 올 수 있으므로
  // 그 전에는 home이 준 같은 도시 자료를 쓴다. 지도에서 성을 눌러도 창이 지도 조회를 기다리지 않는다.
  // 이름, 규모, 종류는 home을 먼저 쓴다. 증축 직후 turn.result는 home.get만 다시 받으므로 캐시된 지도의 옛 규모와
  // 새 영지 칸이 한 화면에 섞이지 않게 한다(PR #674 Codex 리뷰). 지역처럼 home에 없는 값만 지도에서 채운다.
  const homeCity = data?.city;
  const mapCity = cities.find((city) => city.key === homeCity?.key);
  const myCity = homeCity
    ? {
        key: homeCity.key,
        name: homeCity.name,
        level: homeCity.level,
        kind: homeCity.kind,
        region: 'region' in homeCity ? homeCity.region : mapCity?.region,
      }
    : undefined;
  // 성 화면 대사의 이름 자리: 군주 자리에 내 세력 이름(세력은 군주 이름을 쓴다), 태수 자리에 내 장수, 적은 도시가 가장 많은 다른 세력, 성 안 장수.
  const myNationName = nations.find((nation) => nation.id === general?.nationId)?.name;
  const rival = nations
    .filter((nation) => nation.id !== general?.nationId)
    .map((nation) => ({ name: nation.name, n: cities.filter((city) => city.nationId === nation.id).length }))
    .sort((a, b) => b.n - a.n)[0]?.name;
  const cityTalkContext = {
    ruler: myNationName ?? '주공',
    taesu: general ? displayName(general.name) : '태수',
    enemy: rival ?? '적',
    generals: (map.data?.generals ?? [])
      .filter((g) => g.cityKey === data?.city?.key && g.id !== general?.id)
      .map((g) => displayName(g.name))
      .slice(0, 8),
  };
  const ground = data ? stageArt(`band/ground/${bandRole(data.general)}.webp`) : null;
  const myGrade = myCity ? cityGrade(asSiteKind(myCity.kind), myCity.level) : null;
  // 끝난 판은 결과에 저장한 종료 연월을 쓴다.
  const shownDate = summary.data?.result ?? summary.data?.gameDate;
  const date = shownDate ? `${shownDate.year}년 ${shownDate.month}월` : '';
  const countdown = useTurnCountdown(data?.nextTurnAt ?? null, () => void home.refetch());
  const left = countdown.seconds;

  // 휘하 장수. 부곡이 없는 월드에서는 조회가 거절되므로 내 장수만 보인다.
  const campaign = useQuery({ ...trpc.campaign.get.queryOptions({ worldId }), retry: false });
  const retinue: RailGeneral[] = (campaign.data?.links ?? [])
    .filter((link) => link.masterId === campaign.data?.actorId)
    .flatMap((link) => {
      const person = campaign.data?.people.find((row) => row.id === link.personId);
      return person ? [{ ...person, troops: person.commanded }] : [];
    });
  // 내 병력도 부곡까지 센 값이다. 부곡이 없는 월드는 장수가 직접 거느린 병사 수다.
  const myTroops = campaign.data
    ? (campaign.data.people.find((row) => row.id === campaign.data?.actorId)?.commanded ?? null)
    : errorCode(campaign.error) === 'PRECONDITION_FAILED'
      ? (general?.crew ?? null)
      : null;
  const next = topbarStatus(summary.data, noGeneral, countdown, formatRemaining);
  // 장수 줄의 짧은 시계. 월드가 멈췄거나 끝났으면 남은 시간 대신 그 상태를 적는다.
  const clock =
    summary.data && summary.data.status !== 'RUNNING'
      ? next
      : left === null
        ? '—'
        : countdown.waiting
          ? '정산 중'
          : formatRemaining(left);
  // 장수가 없는 계정은 예턴 상태 대신 장수 만들기 안내를 본다.
  const shownTurns = turnStatus && !noGeneral ? turnStatus : null;
  const turnBadge = shownTurns ? turnStatusBadge(shownTurns) : null;
  const badge = turnBadge ? (
    <span className={styles.turnBadge} data-danger={turnBadge === '!' || undefined} aria-hidden="true">
      {turnBadge}
    </span>
  ) : null;
  // 고른 도시는 이미 명령의 대상 도시 기본값이다. 성 화면으로 가서 명령 띠에 초점만 옮긴다.
  const commandHere = () => {
    setPanel(null);
    setView('city');
    setFocusBand(true);
  };
  // 얼굴을 누르면 그 장수가 있는 곳으로 간다. 내 성이면 성 화면, 아니면 전체 지도가 날아간다.
  const visit = (key: number) => {
    if (key === myCityKey && view === 'overview') return switchView('city');
    if (key === myCityKey) {
      sound.play('tap');
      leavePage();
      setMenuOpen(false);
      return setQuick((open) => !open);
    }
    if (view === 'city') switchView('overview');
    else sound.play('tap');
    setQuick(false);
    setFly((old) => ({ key, seq: (old?.seq ?? 0) + 1 }));
    goTo(key);
  };
  // 성 화면의 도시 판은 전에 지도에서 고른 성이 아니라 보고 있는 내 성으로 연다. 열려 있으면 닫는다.
  const openFromMenu = (key: Panel) =>
    openPanel(key, key === 'city' && view === 'city' && panel !== 'city' ? myCityKey : undefined);
  const pickGeneral = (id: number) => {
    if (id !== general?.id) return openPanel('retinue');
    sound.play('tap');
    leavePage();
    if (view === 'overview') setView('city');
    setMenuOpen(false);
    setQuick((open) => view === 'overview' || !open);
  };
  // 위 가운데 띠: 성 화면에서는 내 성, 전체 지도에서는 고른 성이다. 남의 성은 지도가 준 값만 보인다.
  const shownKey = view === 'city' ? myCityKey : cityKey;
  const shownCity = cities.find((city) => city.key === shownKey);
  const shownNation =
    shownCity?.nationId === undefined || shownCity.nationId === null
      ? null
      : (nationById.get(shownCity.nationId) ?? null);

  const withHome = (render: (home: NonNullable<typeof data>) => ReactNode) => {
    if (data) return render(data);
    if (noGeneral) return <NoGeneral worldId={worldId} />;
    if (home.isError)
      return <QueryError error={home.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void home.refetch()} />;
    return <LoadingState />;
  };

  const panelBody = (key: Panel) => {
    if (key === 'season') return <SeasonResult result={summary.data?.result ?? null} />;
    if (key === 'general')
      return withHome((home) => (
        <GeneralInfo
          equipment={equipment}
          worldId={worldId}
          home={home}
          cityName={cityName(home.general.cityKey)}
          nation={home.general.nationId === null ? undefined : nationById.get(home.general.nationId)}
          onSelectCity={selectCity}
        />
      ));
    if (key === 'realm')
      return map.data ? (
        <>
          <RealmPanel
            worldId={worldId}
            nations={nations}
            cities={cities}
            generals={map.data.generals}
            myNationId={general?.nationId ?? null}
          />
          <MapLegend cities={cities} nations={nations} />
        </>
      ) : (
        <LoadingState />
      );
    if (key === 'retinue')
      return withHome(() => (
        <>
          <CampaignPanel worldId={worldId} />
          <RetinueOrdersPanel worldId={worldId} />
        </>
      ));
    if (key === 'city') {
      const target = infoCity ?? cityKey;
      return target !== null ? (
        <>
          {/* 저장할 수 있을 때만. 지도에서 고른 도시가 명령의 대상이 된다. */}
          {target === cityKey && (turnStatus?.kind === 'saved' || turnStatus?.kind === 'unsaved') ? (
            <button type="button" className={`kit-button ${styles.commandHere}`} onClick={commandHere}>
              이 도시로 명령 고르기
            </button>
          ) : null}
          <CityInfo worldId={worldId} cityKey={target} nations={nations} onSelectCity={selectCity} summary />
        </>
      ) : (
        <EmptyState title="지도에서 도시를 고르세요" />
      );
    }
    if (key === 'nation')
      return withHome((home) => (
        <NationInfo worldId={worldId} nation={home.nation} cities={cities} nations={nations} presence={home.presence} />
      ));
    return <MainRecords worldId={worldId} clock={summary.data} nations={nations} cities={cities} />;
  };
  const active = PANELS.find((item) => item.key === panel) ?? null;
  const sheetOpen = narrow && (panel !== null || turnsOpen);

  const grip = (
    <button
      type="button"
      className={styles.grip}
      aria-label={sheetFull ? '서랍 반쯤 내리기' : '서랍 끝까지 올리기'}
      onPointerDown={onGripDown}
      onPointerUp={onGripUp}
    >
      <span aria-hidden="true" />
    </button>
  );

  return (
    <div
      className={`${styles.stage} ${sheetOpen ? styles.sheetOpen : ''} ${sheetFull ? styles.sheetFull : ''}`}
      data-testid="map-stage"
      data-view={view}
      data-turns={turnsOpen || undefined}
      data-window={menuOpen || panel !== null || turnsOpen || page !== null || district !== null || undefined}
    >
      <h1 className={styles.srOnly}>군략도</h1>
      {shownTurns ? (
        <span id={turnStatusId} className={styles.srOnly} data-testid="main-turn-status">
          {turnStatusText(shownTurns)}
        </span>
      ) : null}
      {/* 창이 덮는 동안 뒤의 지도와 명령 띠는 누를 수 없다. 글쇠로 옮겨 가 보이지 않는 명령을 넣는 일을 막는다. */}
      <div className={styles.map} inert={page !== null}>
        {view === 'city' && data ? (
          data.city ? (
            <CityScene
              cityName={cityName(data.city.key)}
              kind={asSiteKind(myCity?.kind)}
              level={myCity?.level}
              place={myCity ? { name: myCity.name, region: myCity.region } : undefined}
              land={data.land}
              upgrading={Boolean(data.land?.upgrade?.preparing.length)}
              season={seasonOf(summary.data?.gameDate.month)}
              conditions={cityConditions(data.city)}
              talkContext={cityTalkContext}
              factionColor={nations.find((nation) => nation.id === general?.nationId)?.color ?? undefined}
              onOpen={(next) => {
                sound.play('open');
                setPanel(null);
                setTurnsOpen(false);
                setDistrict(next);
              }}
            />
          ) : (
            <CampScene
              placeName={cityName(myCityKey)}
              season={seasonOf(summary.data?.gameDate.month)}
              factionColor={nations.find((nation) => nation.id === general?.nationId)?.color ?? undefined}
            />
          )
        ) : map.data ? (
          <WorldMap
            operationalMap={map.data.operationalMap}
            cities={cities}
            nations={nations}
            myCityKey={myCityKey}
            myNationId={general ? general.nationId : undefined}
            selectedKey={cityKey}
            onSelect={selectCity}
            generals={map.data.generals}
            fill
            focusKey={fly?.key ?? null}
            focusSeq={fly?.seq}
          />
        ) : map.isError ? (
          <QueryError error={map.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void map.refetch()} />
        ) : (
          <div className={styles.waiting}>
            <LoadingState />
          </div>
        )}
      </div>

      <StatusStrip
        home={data}
        message={noGeneral ? '장수가 없습니다' : '장수를 불러오는 중입니다'}
        date={date}
        next={next}
        clockMode={summary.data?.clockMode}
        realtime={realtime}
      />
      <StageNotices
        worldId={worldId}
        officeRequests={data?.pendingCityOfficeRequests ?? 0}
        engineStale={summary.data?.engineStale === true}
        brief={page !== null}
      >
        {noGeneral ? (
          <NoGeneral worldId={worldId} />
        ) : home.isError && !data ? (
          <QueryError error={home.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void home.refetch()} />
        ) : null}
      </StageNotices>
      <Medals
        items={[
          ...(narrow
            ? []
            : (['general', 'retinue', 'nation'] as const).map((key) => {
                const item = PANELS.find((entry) => entry.key === key)!;
                return {
                  key,
                  label: labelOf(item),
                  icon: item.icon,
                  on: panel === key,
                  onPress: () => openFromMenu(key),
                };
              })),
          {
            key: 'menu',
            label: '전체',
            title: '메뉴',
            icon: 'icon-more',
            badge: inbox,
            badgeNote: inbox > 0 ? `제안함 ${inbox}건 대기` : '',
            on: menuOpen,
            controls: 'stage-menu',
            onPress: () => {
              sound.play(menuOpen ? 'close' : 'open');
              setQuick(false);
              setMenuOpen((open) => !open);
            },
          },
          {
            key: 'messages',
            label: '서신',
            title: '메시지',
            icon: 'letter',
            badge: unreadTotal(unreadCounts),
            badgeNote: unreadNote(unreadCounts),
            urgent: unreadBadges(unreadCounts).diplomacy > 0,
            on: page === 'messages',
            onPress: () => {
              sound.play('open');
              if (page === 'messages') leavePage();
              else void navigate({ to: '/w/$worldId/messages', params: { worldId } });
            },
          },
        ]}
      />
      {shownKey !== null && !narrow ? (
        <CityStrip
          name={cityName(shownKey)}
          grade={
            shownKey === myCity?.key
              ? myGrade
              : shownCity
                ? cityGrade(asSiteKind(shownCity.kind), shownCity.level)
                : null
          }
          nation={shownNation}
          city={shownKey === data?.city?.key ? (data?.city ?? null) : null}
          empty={shownKey === myCity?.key ? data?.land?.slots.filter((slot) => !slot.building).length : undefined}
          onOpen={() => openPanel('city', view === 'city' ? myCityKey : null)}
        />
      ) : null}

      {menuOpen ? (
        <section id="stage-menu" className={`kit-window ${styles.menu}`} aria-label="게임 메뉴">
          {summary.data ? (
            <WorldProgress worldId={worldId} world={summary.data} nations={nations.length} sites={cities.length} />
          ) : null}
          <div className={styles.menuFirst}>
            {PANELS.filter(
              (item) =>
                item.key === 'realm' ||
                item.key === 'city' ||
                item.key === 'records' ||
                (item.key === 'season' && ended),
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                className={styles.menuPanel}
                aria-pressed={panel === item.key}
                onClick={() => {
                  setMenuOpen(false);
                  openFromMenu(item.key);
                }}
              >
                <Thing name={item.icon} size={34} />
                {item.title}
              </button>
            ))}
          </div>
          <StageMenu
            worldId={worldId}
            nationId={nation?.id ?? null}
            cityKey={myCityKey}
            selectedCity={selected}
            officerLevel={general?.officerLevel ?? 0}
            inbox={inbox}
          />
          <div className={styles.menuFoot}>
            <Link to="/lobby" className={styles.menuLink}>
              로비
            </Link>
            <AccountLinks className={styles.menuLink} logout />
            <button
              type="button"
              className={`${styles.menuLink} ${styles.menuSound}`}
              aria-pressed={sound.enabled}
              onClick={sound.toggle}
            >
              <StageIcon name={sound.enabled ? 'soundOn' : 'soundOff'} size={18} />
              효과음 {sound.enabled ? '켬' : '끔'}
            </button>
          </div>
        </section>
      ) : null}

      {/* 왼쪽 장수 목록과 예턴 단추. 무엇을 열어도 제자리에 있다. */}
      {data && !narrow ? (
        <GeneralRail
          home={data}
          troops={myTroops}
          retinue={retinue}
          cityName={cityName}
          countdown={clock}
          selectedId={quick ? data.general.id : null}
          onVisit={visit}
          onPick={pickGeneral}
        >
          <button
            type="button"
            className={styles.turnsButton}
            onClick={toggleTurns}
            aria-expanded={turnsOpen}
            aria-describedby={shownTurns ? turnStatusId : undefined}
          >
            <Thing name="icon-turns" size={30} />
            <strong>예턴 {badge}</strong>
            <TurnPeek worldId={worldId} inline />
          </button>
        </GeneralRail>
      ) : null}
      {quick && view === 'city' && data ? (
        <QuickCommands
          general={data.general}
          onClose={() => setQuick(false)}
          onPick={(key) => {
            sound.play('tap');
            setQuick(false);
            setPick((old) => ({ key, seq: (old?.seq ?? 0) + 1 }));
          }}
        />
      ) : null}

      {/* 오른쪽 아래: 전체 지도와 형세, 축소 지도. */}
      {!narrow ? (
        <div className={styles.corner}>
          <div className={styles.pills}>
            <button
              type="button"
              className={styles.pill}
              onClick={() => {
                setQuick(false);
                switchView(view === 'overview' ? 'city' : 'overview');
              }}
              data-testid="stage-view"
            >
              <Thing name={view === 'overview' ? 'icon-main' : 'icon-map'} size={24} />
              {view === 'overview' ? '내 성으로' : '전체 지도'}
            </button>
            <button
              type="button"
              className={styles.pill}
              aria-pressed={panel === 'realm'}
              onClick={() => openPanel('realm')}
            >
              <Thing name="icon-ranking" size={24} />
              형세
            </button>
          </div>
          {map.data ? (
            <section className={styles.minimap} aria-label="축소 지도">
              <SchematicMap
                cities={cities}
                nations={nations}
                candidates={null}
                value={selected ?? null}
                here={myCityKey}
                onPick={(key) => {
                  if (view === 'city') switchView('overview');
                  setFly((old) => ({ key, seq: (old?.seq ?? 0) + 1 }));
                  goTo(key);
                }}
                label="축소 지도"
                compact
                geography={map.data.operationalMap}
              />
            </section>
          ) : null}
        </div>
      ) : null}
      {data && !narrow ? (
        <div className={styles.cardLog}>
          <LogCard home={data} onOpen={() => openPanel('records')} />
        </div>
      ) : null}

      {view === 'city' && district && myCity ? (
        <CastleWindow
          key={district}
          district={district}
          cityName={myCity.name}
          grade={myGrade}
          land={data?.land}
          onReserve={reserveLand}
          onScaleReserve={reserveScaleHere}
          nationTurnsHref={`/w/${worldId}/nation/turns`}
          onClose={() => setDistrict(null)}
        />
      ) : null}

      {view === 'city' && ground ? (
        <div
          className={styles.ground}
          style={{ '--ground': `url("${ground}")` } as CSSProperties}
          aria-hidden="true"
          data-testid="stage-ground"
        />
      ) : null}
      {/* 명령 띠 자리: 성 화면(진영 화면) 맨 아래. 예턴 편집기가 띠를 이리로 그린다(D-106). */}
      {view === 'city' ? (
        <div ref={setBandSlot} className={styles.band} inert={page !== null} data-testid="stage-band" />
      ) : null}

      {/* 주소로 여는 창(외교, 인사부, 기록 …). 성과 가장자리 판은 그대로 두고 장수 목록 오른쪽을 넓게 쓴다. */}
      {page !== null ? (
        <main
          ref={pageRef}
          tabIndex={-1}
          className={`kit-window ${styles.panel} ${styles.page}`}
          data-tone={pageTone(page)}
          data-testid="stage-page"
        >
          <button
            type="button"
            className={`${styles.close} ${styles.pageClose}`}
            aria-label="창 닫기"
            onClick={leavePage}
          >
            <StageIcon name="close" size={18} />
          </button>
          <div className={styles.pageBody}>
            <SanctionNotice worldId={worldId} />
            {children}
          </div>
        </main>
      ) : null}

      {active && page === null ? (
        <aside
          className={`kit-window ${styles.panel} ${styles.window}`}
          data-tone={active.tone}
          aria-labelledby="stage-left-title"
        >
          {narrow ? grip : null}
          <div className={styles.panelHead}>
            <Thing name={active.icon} size={32} />
            <h2 id="stage-left-title" className={styles.panelTitle}>
              {titleOf(active)}
            </h2>
            <span className={styles.spacer} />
            <button
              type="button"
              className={styles.close}
              aria-label={`${titleOf(active)} 판 닫기`}
              onClick={() => (narrow ? closeSheet() : openPanel(null))}
            >
              <StageIcon name="close" size={18} />
            </button>
          </div>
          <div className={styles.panelBody}>
            <div className={styles.sheetSanction}>
              <SanctionNotice worldId={worldId} />
            </div>
            {panelBody(active.key)}
          </div>
        </aside>
      ) : null}

      {/* 예턴 창. 편집기는 닫아도 내리지 않고 감춘다. 저장하지 않은 편집이 남는다. */}
      <aside
        ref={turnsRef}
        className={`kit-window ${styles.panel} ${styles.window}`}
        data-tone="realm"
        aria-labelledby="stage-right-title"
        hidden={!turnsOpen || page !== null}
      >
        {narrow ? grip : null}
        <div className={styles.panelHead}>
          <Thing name="icon-turns" size={32} />
          <h2 id="stage-right-title" className={styles.panelTitle}>
            내 예턴
          </h2>
          <span className={styles.spacer} />
          <button
            type="button"
            className={styles.close}
            aria-label="내 예턴 판 닫기"
            onClick={narrow ? closeSheet : toggleTurns}
          >
            <StageIcon name="close" size={18} />
          </button>
        </div>
        <div className={styles.panelBody}>
          {turnsOpen ? (
            <div className={styles.sheetSanction}>
              <SanctionNotice worldId={worldId} />
            </div>
          ) : null}
          <PolicyBar worldId={worldId} />
          {view === 'overview' ? (
            // 전체 지도에서는 예턴을 보기만 한다. 넣기와 고치기는 성 화면에서 한다(D-106).
            <TurnPeek worldId={worldId} onBack={() => switchView('city')} backLabel="성으로 돌아가기" />
          ) : null}
          <div hidden={view === 'overview'}>
            <TurnEditor
              worldId={worldId}
              selectedCityKey={selected ?? null}
              onStatus={setTurnStatus}
              renderTop={(draft) => (
                <>
                  <DraftBridge draft={draft} target={draftRef} />
                  <AdvicePanel key={worldId} worldId={worldId} draft={draft} />
                </>
              )}
              pickerTarget={view === 'city' ? bandSlot : null}
              pickRequest={pick}
              onPickHeld={showTurns}
              scene={`${pathname}#${hash} ${view}`}
              collapsed={!turnsOpen}
            />
          </div>
        </div>
      </aside>

      {/* 모바일 아래 탭 막대: 엄지가 닿는 자리에 큰 단추. */}
      <nav className={styles.tabbar} aria-label="게임 탭" data-testid="stage-tabbar">
        {PANELS.filter((item) => item.key === 'general' || item.key === 'city' || item.key === 'nation').map((item) => (
          <button
            key={item.key}
            type="button"
            className={styles.tabButton}
            aria-pressed={panel === item.key}
            onClick={() => openFromMenu(item.key)}
          >
            <Thing name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
        <button
          type="button"
          className={`${styles.tabButton} ${styles.tabMain}`}
          aria-pressed={turnsOpen}
          aria-describedby={shownTurns ? turnStatusId : undefined}
          onClick={toggleTurns}
        >
          <Thing name="icon-turns" size={44} />
          <span>예턴 {badge}</span>
        </button>
        <button
          type="button"
          className={styles.tabButton}
          aria-pressed={panel === 'records'}
          onClick={() => openPanel('records')}
        >
          <Thing name="icon-records" />
          <span>기록</span>
        </button>
      </nav>

      {/* 세로로 든 휴대폰·태블릿: 가로로 돌려 달라는 안내(CSS가 세로 터치 기기에서만 보인다).
          장수 만들기는 이름과 숫자를 적는 자리라 자판이 덜 가리는 세로로도 쓰게 둔다. */}
      {page === 'create' ? null : (
        <div className={styles.rotate} role="note">
          <span className={styles.rotateIcon} aria-hidden="true" />
          <strong>가로로 돌려 주세요</strong>
          <span>휴대폰과 태블릿에서는 가로 화면으로 즐깁니다.</span>
        </div>
      )}
    </div>
  );
}
