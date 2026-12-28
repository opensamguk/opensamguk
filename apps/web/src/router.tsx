import type { QueryClient } from '@tanstack/react-query';
import { useContext, useEffect, type ReactNode } from 'react';
import {
  Outlet,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
  useRouter,
  useRouterState,
  type RouteComponent,
} from '@tanstack/react-router';
import { parseDiplomacySearch } from './diplomacy/DiplomacyPage';
import { parseAuctionSearch, parseTournamentSearch } from './contest/contestView';
import { parseLoreSearch } from './lore/loreView';
import { parseRankingSearch } from './ranking/rankingView';
import { queryClient, trpc, trpcClient, type Trpc } from './trpc';
import { EmptyState, ErrorState, StateIconsContext } from './ui/States';
import { takeTokenFragment } from './account/tokenEntry';
import {
  accountNext,
  isConsentDenied,
  isVerificationDenied,
  needsConsent,
  needsEmailVerification,
} from './account/access';
import { publicFailure } from './auth/credentials';

// 화면은 들어갈 때 받는다. 첫 화면 묶음에 게임 화면 전부가 실리지 않게 한다.
const BattleSimPage = lazyRouteComponent(() => import('./battleSim/BattleSimPage'), 'BattleSimPage');
const DiplomacyPage = lazyRouteComponent(() => import('./diplomacy/DiplomacyPage'), 'DiplomacyPage');
const InboxPage = lazyRouteComponent(() => import('./inbox/InboxPage'), 'InboxPage');
const CreateGeneralPage = lazyRouteComponent(() => import('./general/CreateGeneralPage'), 'CreateGeneralPage');
const HelpPage = lazyRouteComponent(() => import('./help/HelpPage'), 'HelpPage');
const GameLayout = lazyRouteComponent(() => import('./layout/GameLayout'), 'GameLayout');
const LobbyPage = lazyRouteComponent(() => import('./lobby/LobbyPage'), 'LobbyPage');
const MessagesPage = lazyRouteComponent(() => import('./messages/MessagesPage'), 'MessagesPage');
const NotificationSettingsPage = lazyRouteComponent(
  () => import('./notifications/NotificationSettingsPage'),
  'NotificationSettingsPage',
);
const DevUiPage = lazyRouteComponent(() => import('./pages/DevUiPage'), 'DevUiPage');
const LoginPage = lazyRouteComponent(() => import('./pages/LoginPage'), 'LoginPage');
const MainPage = lazyRouteComponent(() => import('./pages/MainPage'), 'MainPage');
const MapStage = lazyRouteComponent(() => import('./stage/MapStage'), 'MapStage');
const CampaignPage = lazyRouteComponent(() => import('./pages/MyPages'), 'CampaignPage');
const GovernancePage = lazyRouteComponent(() => import('./pages/MyPages'), 'GovernancePage');
const MePage = lazyRouteComponent(() => import('./pages/MyPages'), 'MePage');
const SignupPage = lazyRouteComponent(() => import('./pages/SignupPage'), 'SignupPage');
const NationTurnsPage = lazyRouteComponent(() => import('./personnel/NationTurnsPage'), 'NationTurnsPage');
const PersonnelPage = lazyRouteComponent(() => import('./personnel/PersonnelPage'), 'PersonnelPage');
const CityPage = lazyRouteComponent(() => import('./pages/WorldPages'), 'CityPage');
const MapPage = lazyRouteComponent(() => import('./pages/WorldPages'), 'MapPage');
const NationPage = lazyRouteComponent(() => import('./pages/WorldPages'), 'NationPage');
const RecordsPage = lazyRouteComponent(() => import('./pages/WorldPages'), 'RecordsPage');
const RankingPage = lazyRouteComponent(() => import('./ranking/RankingPage'), 'RankingPage');
const SharedTimelapsePage = lazyRouteComponent(() => import('./timelapse/SharedTimelapsePage'), 'SharedTimelapsePage');
const InspectionPage = lazyRouteComponent(() => import('./operations/InspectionPage'), 'InspectionPage');
const OperationDetailPage = lazyRouteComponent(() => import('./operations/OperationDetailPage'), 'OperationDetailPage');
const OperationsPage = lazyRouteComponent(() => import('./operations/OperationsPage'), 'OperationsPage');
const TurnsPage = lazyRouteComponent(() => import('./turns/TurnsPage'), 'TurnsPage');
const ForgotPasswordPage = lazyRouteComponent(() => import('./account/ForgotPasswordPage'), 'ForgotPasswordPage');
const ResetPasswordPage = lazyRouteComponent(() => import('./account/ResetPasswordPage'), 'ResetPasswordPage');
const VerifyEmailPage = lazyRouteComponent(() => import('./account/VerifyEmailPage'), 'VerifyEmailPage');
const AccountPage = lazyRouteComponent(() => import('./account/AccountPage'), 'AccountPage');
const LegalDocumentPage = lazyRouteComponent(() => import('./legal/LegalDocumentPage'), 'LegalDocumentPage');
const LegalAgreePage = lazyRouteComponent(() => import('./legal/LegalAgreePage'), 'LegalAgreePage');

// 주소 값을 넘기려고 한 번 감싼 화면도 라우터가 미리 받게 한다. 그래야 넘어갈 때 빈 화면이 끼지 않는다.
function withPage(route: () => ReactNode, ...pages: Pick<RouteComponent, 'preload'>[]): RouteComponent {
  return Object.assign(route, {
    preload: async () => {
      await Promise.all(pages.map((page) => page.preload?.()));
    },
  });
}

// 주소 체계: docs/plans/T1-13.md. 로그인 가드: docs/frontend-ui-guidelines.md §4.
interface RouterContext {
  queryClient: QueryClient;
  trpc: Trpc;
}

function NotFound() {
  // 관리자 경로의 권한 없음은 beforeLoad의 notFound()라 이 화면까지 올라올 수 있다. 관리자 화면은 그림을 불러오지 않는다.
  // 라우터처럼 대소문자를 가리지 않는다. 바깥에서 이미 끈 아이콘은 다시 켜지 않는다.
  const admin = useRouterState({ select: (state) => /^\/admin(\/|$)/i.test(state.location.pathname) });
  const icons = useContext(StateIconsContext) && !admin;
  return (
    <StateIconsContext.Provider value={icons}>
      <main style={{ maxWidth: 480, margin: '64px auto' }}>
        <EmptyState title="없는 주소입니다" />
      </main>
    </StateIconsContext.Provider>
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootFrame,
  notFoundComponent: NotFound,
});

function RootFrame() {
  const router = useRouter();
  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'error') return;
        const target = isVerificationDenied(event.action.error)
          ? '/verify-email'
          : isConsentDenied(event.action.error)
            ? '/login'
            : null;
        if (!target || router.state.location.pathname === target) return;
        void queryClient.invalidateQueries({ queryKey: trpc.account.get.queryKey() });
        void router.navigate({
          to: target,
          search: { next: accountNext(router.state.location.href) ?? '/lobby' },
          replace: true,
        });
      }),
    [router],
  );
  return <Outlet />;
}

// 화면 이동마다 서버에 세션을 다시 묻는다. 캐시만 보면 다른 탭에서 로그아웃했거나
// 세션이 만료된 뒤에도 이전 사용자로 통과한다 (T1-14 Codex 리뷰 1).
async function currentUser({ queryClient, trpc }: RouterContext) {
  const { user } = await queryClient.fetchQuery({ ...trpc.auth.me.queryOptions(), staleTime: 0 });
  return user;
}

async function requireGameAccess(context: RouterContext, next: string) {
  const destination = accountNext(next) ?? '/lobby';
  if (!(await currentUser(context)))
    throw redirect({ to: '/login', search: destination === '/' ? {} : { next: destination } });
  let account;
  try {
    account = await context.queryClient.fetchQuery({ ...context.trpc.account.get.queryOptions(), staleTime: 0 });
  } catch (error) {
    if (publicFailure(error)?.code === 'UNAUTHORIZED') throw redirect({ to: '/login', search: { next: destination } });
    throw error;
  }
  if (needsEmailVerification(account))
    throw redirect({ to: '/verify-email', search: { next: destination }, replace: true });
  if (needsConsent(account)) throw redirect({ to: '/login', search: { next: destination }, replace: true });
}

function GuardError() {
  const router = useRouter();
  return (
    <main style={{ maxWidth: 480, margin: '64px auto' }}>
      <ErrorState title="서버에 연결할 수 없습니다" onRetry={() => void router.invalidate()} />
    </main>
  );
}

// 관리자 진입의 권한 확인 실패·권한 없음 화면. 관리자 화면은 그림을 불러오지 않는다(AC-M3-08 CH-12).
function AdminGuardError() {
  return (
    <StateIconsContext.Provider value={false}>
      <GuardError />
    </StateIconsContext.Provider>
  );
}
function AdminNotFound() {
  return (
    <StateIconsContext.Provider value={false}>
      <NotFound />
    </StateIconsContext.Provider>
  );
}

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  validateSearch: (search: Record<string, unknown>): { next?: string } => {
    const next = accountNext(search.next);
    return next ? { next } : {};
  },
  beforeLoad: async ({ context, search }) => {
    await requireGameAccess(context, search.next ?? '/');
    // 로그인했으면 로비로 보낸다 (T2-04). 예전에는 첫 RUNNING 월드로 보냈다 (T1-16).
    throw redirect({ href: search.next && search.next !== '/' ? search.next : '/lobby', replace: true });
  },
  errorComponent: GuardError,
});

// 로비 (T2-04). 로그인하지 않아도 월드 목록을 본다. 참가 버튼만 로그인 여부로 바뀐다.
const lobbyRoute = createRoute({ getParentRoute: () => rootRoute, path: 'lobby', component: LobbyPage });

const authSearch = (search: Record<string, unknown>): { next?: string } =>
  typeof search.next === 'string' ? { next: search.next } : {};

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'login',
  validateSearch: authSearch,
  beforeLoad: async ({ context, search }) => {
    const user = await currentUser(context).catch(() => null);
    if (!user) return { consentUserId: null };
    const destination = accountNext(search.next) ?? '/lobby';
    const account = await context.queryClient.fetchQuery({ ...context.trpc.account.get.queryOptions(), staleTime: 0 });
    if (needsEmailVerification(account))
      throw redirect({ to: '/verify-email', search: { next: destination }, replace: true });
    if (needsConsent(account)) return { consentUserId: user.id };
    throw redirect({ href: destination, replace: true });
  },
  component: withPage(
    function LoginRoute(): ReactNode {
      const { consentUserId } = loginRoute.useRouteContext();
      const { next } = loginRoute.useSearch();
      return consentUserId ? (
        <LegalAgreePage key={consentUserId} viewerId={consentUserId} next={next} />
      ) : (
        <LoginPage />
      );
    },
    LoginPage,
    LegalAgreePage,
  ),
  errorComponent: GuardError,
});
const signupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'signup',
  validateSearch: authSearch,
  component: SignupPage,
});

const forgotPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'forgot-password',
  component: ForgotPasswordPage,
});
const resetPasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'reset-password',
  beforeLoad: ({ location, preload }) => ({
    accountToken: takeTokenFragment(location.hash, !preload),
    tokenEntryKey: crypto.randomUUID(),
  }),
  component: withPage(function ResetTokenRoute(): ReactNode {
    const { tokenEntryKey } = resetPasswordRoute.useRouteContext();
    return <ResetPasswordPage key={tokenEntryKey} />;
  }, ResetPasswordPage),
});
const verifyEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'verify-email',
  validateSearch: (search: Record<string, unknown>): { next?: string } => {
    const next = accountNext(search.next);
    return next ? { next } : {};
  },
  beforeLoad: async ({ context, location, search, preload }) => {
    const accountToken = takeTokenFragment(location.hash, !preload);
    if (accountToken.kind === 'missing' && !(await currentUser(context)))
      throw redirect({ to: '/login', search: { next: search.next ?? '/verify-email' } });
    return { accountToken, tokenEntryKey: crypto.randomUUID() };
  },
  component: withPage(function VerifyTokenRoute(): ReactNode {
    const { tokenEntryKey } = verifyEmailRoute.useRouteContext();
    return <VerifyEmailPage key={tokenEntryKey} />;
  }, VerifyEmailPage),
  errorComponent: GuardError,
});
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'account',
  beforeLoad: async () => {
    const { user } = await trpcClient.auth.me.query();
    if (!user) throw redirect({ to: '/login', search: { next: '/account' } });
    return { accountUserId: user.id };
  },
  component: withPage(function AccountRoute(): ReactNode {
    const { accountUserId } = accountRoute.useRouteContext();
    return <AccountPage key={accountUserId} viewerId={accountUserId} />;
  }, AccountPage),
  errorComponent: GuardError,
});
// 지난 플레이 기록 (INT-32). 본인 기록만 보므로 계정 화면과 같은 로그인 확인을 거친다.
const PastPlaysPage = lazyRouteComponent(() => import('./account/PastPlaysPage'), 'PastPlaysPage');
const pastPlaysRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'account/plays',
  beforeLoad: async () => {
    const { user } = await trpcClient.auth.me.query();
    if (!user) throw redirect({ to: '/login', search: { next: '/account/plays' } });
    return { accountUserId: user.id };
  },
  component: withPage(function PastPlaysRoute(): ReactNode {
    const { accountUserId } = pastPlaysRoute.useRouteContext();
    return <PastPlaysPage key={accountUserId} viewerId={accountUserId} />;
  }, PastPlaysPage),
  errorComponent: GuardError,
});

const termsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'legal/terms',
  component: withPage(() => <LegalDocumentPage docType="TERMS" />, LegalDocumentPage),
});
const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'legal/privacy',
  component: withPage(() => <LegalDocumentPage docType="PRIVACY" />, LegalDocumentPage),
});
const legalAgreeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'legal/agree',
  validateSearch: (search: Record<string, unknown>): { next?: string } => {
    const next = accountNext(search.next);
    return next ? { next } : {};
  },
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/login', search: { next: search.next ?? '/lobby' }, replace: true });
  },
});

// 계정 단위 알림 설정 (T2-21). 월드와 무관하고 로그인이 필요하다.
const notificationSettingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'settings/notifications',
  beforeLoad: async ({ context, location }) => {
    await requireGameAccess(context, location.href);
  },
  component: NotificationSettingsPage,
  errorComponent: GuardError,
});

// 새 월드 신청 (INT-32). 월드에 들어가지 않은 사람도 신청하고 추천한다.
const proposalsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'proposals',
  beforeLoad: async ({ context, location }) => {
    await requireGameAccess(context, location.href);
  },
  component: lazyRouteComponent(() => import('./proposal/ProposalPage'), 'ProposalPage'),
  errorComponent: GuardError,
});

// 전투 연습장 (INT-31). 서버에 묻지 않고 결과를 저장하지 않으므로 로그인 없이 연다.
const practiceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'practice',
  component: lazyRouteComponent(() => import('./clash/ClashPage'), 'ClashPage'),
});

// 게임 화면은 모두 로그인이 필요하다. 로그인 뒤 원래 주소로 돌아오도록 next에 담는다.
const worldRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'w/$worldId',
  beforeLoad: async ({ context, location }) => {
    await requireGameAccess(context, location.href);
  },
  component: GameLayout,
  errorComponent: GuardError,
});

// 메인 작업 화면. ?city는 지도에서 고른 도시다 (없으면 내 장수의 도시).
const mainSearch = (search: Record<string, unknown>): { city?: number } => {
  const city = Number(search.city);
  return Number.isInteger(city) && city > 0 && city <= 2_147_483_647 ? { city } : {};
};
// 메인은 ?ui=map이면 지도 바탕 게임 화면(INT-29 1단계)으로 연다. 다른 값·없음은 지금 메인이다.
const worldMainSearch = (search: Record<string, unknown>): { city?: number; ui?: 'map' } => ({
  ...mainSearch(search),
  ...(search.ui === 'map' ? { ui: 'map' as const } : {}),
});
const worldIndexRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: '/',
  validateSearch: worldMainSearch,
  component: withPage(
    function WorldMainRoute(): ReactNode {
      const { ui } = worldIndexRoute.useSearch();
      return ui === 'map' ? <MapStage /> : <MainPage />;
    },
    MainPage,
    MapStage,
  ),
});

// 아래 주소는 직접 접근·새로고침 호환용 보조 화면이다. 핵심 조작은 메인에서 한다 (소유자 UI 정정 2026-10-21).
const mapRoute = createRoute({ getParentRoute: () => worldRoute, path: 'map', component: MapPage });

const turnsRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'turns',
  component: TurnsPage,
});

const cityRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'city/$cityKey',
  component: withPage(function CityRoute(): ReactNode {
    const { cityKey } = cityRoute.useParams();
    return <CityPage key={cityKey} cityKeyParam={cityKey} />;
  }, CityPage),
});

const nationRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'nation/$nationId',
  component: withPage(function NationRoute(): ReactNode {
    const { nationId } = nationRoute.useParams();
    return <NationPage key={nationId} nationIdParam={nationId} />;
  }, NationPage),
});

// 인사부와 국가 예턴 (T2-06). nation/:nationId보다 고정 경로가 먼저 맞는다.
const personnelRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'nation/personnel',
  component: PersonnelPage,
});
const nationTurnsRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'nation/turns',
  component: NationTurnsPage,
});

// 장수 동향(activity)·전투 기록(battles)은 INT-25·INT-26에서 더했다. 모르는 값은 내 장수 탭이다.
const RECORD_TABS = ['general', 'battles', 'nation', 'activity', 'world', 'timelapse', 'intel'] as const;
type RecordTab = (typeof RECORD_TABS)[number];

const recordsRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'records',
  validateSearch: (search: Record<string, unknown>): { tab: RecordTab; city?: number | undefined } => ({
    tab: RECORD_TABS.includes(search.tab as RecordTab) ? (search.tab as RecordTab) : 'general',
    city: mainSearch(search).city,
  }),
  component: withPage(function RecordsRoute(): ReactNode {
    const { tab, city } = recordsRoute.useSearch();
    return <RecordsPage tab={tab} {...(city === undefined ? {} : { city })} />;
  }, RecordsPage),
});

// 순위 (T2-23). 주소: /w/:worldId/ranking?tab=generals|nations&by=…
const rankingRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'ranking',
  validateSearch: parseRankingSearch,
  component: RankingPage,
});

// 토너먼트와 베팅, 경매장 (INT-32). 자주 여는 화면이 아니라 따로 불러온다.
const tournamentRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'tournament',
  validateSearch: parseTournamentSearch,
  component: lazyRouteComponent(() => import('./contest/TournamentPage'), 'TournamentPage'),
});
const auctionRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'auction',
  validateSearch: parseAuctionSearch,
  component: lazyRouteComponent(() => import('./contest/AuctionPage'), 'AuctionPage'),
});

// 사료집 (D-120). 주소: /w/:worldId/lore?tab=people|places|years|terms&name=…
const loreRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'lore',
  validateSearch: parseLoreSearch,
  component: lazyRouteComponent(() => import('./lore/LorePage'), 'LorePage'),
});

// 내 신상과 설문 (INT-32).
const affairsRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'affairs',
  component: lazyRouteComponent(() => import('./affairs/AffairsPage'), 'AffairsPage'),
});
const surveyRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'survey',
  component: lazyRouteComponent(() => import('./affairs/SurveyPage'), 'SurveyPage'),
});

// 전투 시뮬레이터 (T4-34). 사용자가 넣은 가정으로 교전 한 번을 Web Worker에서 계산하는 보조 화면이다.
const simulatorRoute = createRoute({ getParentRoute: () => worldRoute, path: 'simulator', component: BattleSimPage });

// 외교실 (T2-08, INT-20 국가 탭). 주소: /w/:worldId/diplomacy?tab=nations|incoming|outgoing|active|ended|write|trust
const diplomacyRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'diplomacy',
  validateSearch: parseDiplomacySearch,
  component: withPage(function DiplomacyRoute(): ReactNode {
    const { tab } = diplomacyRoute.useSearch();
    return <DiplomacyPage tab={tab} />;
  }, DiplomacyPage),
});
// 받은 제안함 (INT-20). 발령·휘하·외교 제안을 모아 보고 답하는 화면으로 잇는다.
const inboxRoute = createRoute({ getParentRoute: () => worldRoute, path: 'inbox', component: InboxPage });
// 메시지 전체 화면 (T2-10). 메인 오른쪽 메시지 패널과 같은 부품이다.
const messagesRoute = createRoute({ getParentRoute: () => worldRoute, path: 'messages', component: MessagesPage });

// 국가 작전판 (T2-12). 목록·만들기, 작전 타임라인, 감찰. nation/inspection은 nation/$nationId보다 먼저 맞는다(정적 경로 우선).
const operationsRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'operations',
  component: OperationsPage,
});
const operationRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'operations/$operationId',
  component: withPage(function OperationRoute(): ReactNode {
    const { operationId } = operationRoute.useParams();
    return <OperationDetailPage key={operationId} operationId={operationId} />;
  }, OperationDetailPage),
});
const inspectionRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'nation/inspection',
  component: InspectionPage,
});

// 메인에서 옮긴 전용 화면 (INT-25, D-085). 통치는 nation/$nationId보다 먼저 맞는다(정적 경로 우선).
const governanceRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'nation/governance',
  component: GovernancePage,
});
const campaignRoute = createRoute({ getParentRoute: () => worldRoute, path: 'campaign', component: CampaignPage });
const meRoute = createRoute({ getParentRoute: () => worldRoute, path: 'me', component: MePage });

const createGeneralRoute = createRoute({
  getParentRoute: () => worldRoute,
  path: 'create',
  component: CreateGeneralPage,
});

// 도움말 (T2-17). 플레이어 가이드 9개와 생성 명령 목록. 로그인 없이 연다.
const helpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'help',
  component: withPage(() => <HelpPage doc="index" />, HelpPage),
});
const helpDocRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'help/$doc',
  component: withPage(function HelpDocRoute(): ReactNode {
    const { doc } = helpDocRoute.useParams();
    return <HelpPage doc={doc} />;
  }, HelpPage),
});

// 종료 월드 영토 재생 공유 (T4-37). 로그인 없이 연다. 종료 월드가 아니면 공개 조회가 거부하고 화면이 안내한다.
const sharedTimelapseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'share/timelapse/$worldId',
  component: withPage(function SharedTimelapseRoute(): ReactNode {
    const { worldId } = sharedTimelapseRoute.useParams();
    return <SharedTimelapsePage key={worldId} worldId={worldId} />;
  }, SharedTimelapsePage),
});

const devUiRoute = createRoute({ getParentRoute: () => rootRoute, path: 'dev/ui', component: DevUiPage });
// 지도 편집기 (T4-80). devUiRoute처럼 개발 모드에서만 경로 목록에 넣는다. 관리자 콘솔 연결은 T4-81이다.
// 정의도 개발 모드에서만 만들어 운영 빌드에는 편집기 묶음이 생기지 않는다.
const mapEditorRoute = import.meta.env.DEV
  ? createRoute({
      getParentRoute: () => rootRoute,
      path: 'dev/map-editor',
      component: lazyRouteComponent(() => import('./mapEditor/MapEditorPage'), 'MapEditorPage'),
    })
  : null;

const campaignMapEditorRoute = import.meta.env.DEV
  ? createRoute({
      getParentRoute: () => rootRoute,
      path: 'dev/campaign-map-editor',
      component: lazyRouteComponent(() => import('./mapEditor/CampaignMapEditorPage'), 'CampaignMapEditorPage'),
    })
  : null;

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'admin',
  beforeLoad: async ({ location }) => (await import('./admin/access')).requireAdmin(location.href),
  component: lazyRouteComponent(() => import('./admin/AdminPages'), 'AdminLayout'),
  errorComponent: AdminGuardError,
  notFoundComponent: AdminNotFound,
});
const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  component: lazyRouteComponent(() => import('./admin/AdminPages'), 'AdminHome'),
});
const adminUsersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'users',
  component: lazyRouteComponent(() => import('./admin/AdminPages'), 'AdminUsers'),
});
const adminAuditRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'audit',
  component: lazyRouteComponent(() => import('./admin/AdminPages'), 'AdminAudit'),
});
const adminNoticesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'notices',
  component: lazyRouteComponent(() => import('./admin/AdminNotices'), 'AdminNotices'),
});
const adminWorldsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'worlds',
  component: lazyRouteComponent(() => import('./admin/AdminWorlds'), 'AdminWorlds'),
});

const adminPortraitsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'portraits',
  component: lazyRouteComponent(() => import('./admin/AdminPortraits'), 'AdminPortraits'),
});

const adminProposalsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'proposals',
  component: lazyRouteComponent(() => import('./admin/AdminProposals'), 'AdminProposals'),
});

const adminReleasesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: 'releases',
  component: lazyRouteComponent(() => import('./admin/AdminReleases'), 'AdminReleases'),
});

const routeTree = rootRoute.addChildren([
  indexRoute,
  lobbyRoute,
  loginRoute,
  signupRoute,
  forgotPasswordRoute,
  resetPasswordRoute,
  verifyEmailRoute,
  accountRoute,
  pastPlaysRoute,
  termsRoute,
  privacyRoute,
  legalAgreeRoute,
  notificationSettingsRoute,
  proposalsRoute,
  practiceRoute,
  helpRoute,
  helpDocRoute,
  sharedTimelapseRoute,
  adminRoute.addChildren([
    adminIndexRoute,
    adminUsersRoute,
    adminAuditRoute,
    adminNoticesRoute,
    adminWorldsRoute,
    adminPortraitsRoute,
    adminProposalsRoute,
    adminReleasesRoute,
  ]),
  worldRoute.addChildren([
    worldIndexRoute,
    mapRoute,
    turnsRoute,
    cityRoute,
    nationRoute,
    personnelRoute,
    nationTurnsRoute,
    recordsRoute,
    rankingRoute,
    tournamentRoute,
    auctionRoute,
    loreRoute,
    affairsRoute,
    surveyRoute,
    simulatorRoute,
    diplomacyRoute,
    inboxRoute,
    messagesRoute,
    operationsRoute,
    operationRoute,
    inspectionRoute,
    governanceRoute,
    campaignRoute,
    meRoute,
    createGeneralRoute,
  ]),
  ...(import.meta.env.DEV ? [devUiRoute] : []),
  ...(mapEditorRoute ? [mapEditorRoute] : []),
  ...(campaignMapEditorRoute ? [campaignMapEditorRoute] : []),
]);

export const router = createRouter({ routeTree, context: { queryClient, trpc } });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
