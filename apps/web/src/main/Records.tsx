import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Portrait } from '../portrait/Portrait';
import { useInfiniteQuery, type QueryKey } from '@tanstack/react-query';
import { retryUnlessClientError, errorCode } from '../game/errors';
import { formatYearMonth, personalLogDate, tickDate } from '../game/gameDate';
import { displayName } from '../game/names';
import { NoGeneral, QueryError } from '../game/QueryState';
import type { MapCity, MapNation, WorldSummary } from '../game/types';
import { trpcClient, useTRPC } from '../trpc';
import { NationBadge } from '../ui/NationBadge';
import { EmptyState, LoadingState } from '../ui/States';
import { Tag } from '../ui/Tag';
import { ValueDelta } from '../ui/ValueDelta';
import { LogKindIcon, Rich, TextEntityScope } from '../text/RichText';
import { worldEvents } from './infoView';
import {
  activityKey,
  activityLine,
  battleKey,
  battleText,
  flattenPages,
  reviewLines,
  worldTimeline,
  yearbookSummary,
  type BattleItem,
  type FeedLine,
  type WorldItem,
} from './RecordsFeed';
import styles from './Records.module.css';

export type RecordKind = 'general' | 'nation' | 'world';
// 서버 사건 조회로 그리는 기록. RecordList가 아니라 ActivityFeed·BattleList가 그린다.
export type FeedKind = 'activity' | 'battles';
export const RECORD_LABELS: Record<RecordKind | FeedKind, string> = {
  activity: '장수 동향',
  battles: '전투 기록',
  general: '개인 기록',
  nation: '국가 기록',
  world: '중원 정세',
};

type Clock = Pick<WorldSummary, 'startYear' | 'gameDate' | 'nowTick' | 'msPerTick' | 'turnTermMinutes'> | undefined;
const dateOf = (tick: number, clock: Clock) => (clock ? formatYearMonth(tickDate(tick, clock)) : '—');
const logDateOf = (tick: number, clock: Clock) => (clock ? formatYearMonth(personalLogDate(tick, clock)) : '—');
const n = (value: number) => value.toLocaleString('ko-KR');
// 성 화면의 기록 판은 원작처럼 최신 15줄만 보이고, 이어 보기는 기록 화면에서 한다(devsam 동등성, LOG-DIFF.md).
export const MAIN_RECORD_LINES = 15;
// 개인 기록 줄 끝의 작은 시각(원작 <1>HH:MM</>).
const clockOf = (iso: string | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: 'Asia/Seoul',
      });
};
type RecordTab = 'general' | 'activity' | 'world' | 'battles' | 'nation';
// 기록 판에서 기록 화면으로 이어 보는 링크(더 보기 단추 대신).
function MoreLink({ worldId, tab }: { worldId: string; tab: RecordTab }) {
  return (
    <Link to="/w/$worldId/records" params={{ worldId }} search={{ tab }} className={styles.more}>
      기록 화면에서 더 보기
    </Link>
  );
}

// 기록 조회. tRPC의 infiniteQueryOptions는 입력에 direction을 덧붙이는데 서버의 기록 입력은 strict라 거부한다.
// 그래서 커서만 넣어 직접 부르고, 쿼리 키는 같은 procedure 아래에 둬 records 무효화에 함께 걸리게 한다.
function useCursorPages<P extends { nextCursor: string | null }>(
  key: QueryKey,
  fetch: (cursor: string | undefined) => Promise<P>,
  enabled = true,
) {
  return useInfiniteQuery({
    queryKey: [...key, 'pages'] as const,
    queryFn: ({ pageParam }) => fetch(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: P) => last.nextCursor ?? undefined,
    enabled,
    retry: retryUnlessClientError,
  });
}

const withCursor = <T extends object>(input: T, cursor: string | undefined) =>
  cursor === undefined ? input : { ...input, cursor };

// 국가 기록은 서버가 물을 때마다 지금 소속 나라로 찾는다. 나라가 바뀌면 앞 나라의 줄과 커서를 이어 쓰지 않게 키를 나눈다.
function useRecords(kind: RecordKind, worldId: string, enabled: boolean, nationId?: number | null) {
  const trpc = useTRPC();
  const procedures = {
    general: { key: trpc.records.general.queryKey({ worldId }), fetch: trpcClient.records.general.query },
    nation: {
      key: [...trpc.records.nation.queryKey({ worldId }), nationId ?? null],
      fetch: trpcClient.records.nation.query,
    },
    world: { key: trpc.records.world.queryKey({ worldId }), fetch: trpcClient.records.world.query },
  } as const;
  const procedure = procedures[kind];
  return useCursorPages(
    procedure.key,
    (cursor) =>
      (procedure.fetch as (input: { worldId: string; cursor?: string }) => Promise<RecordPage>)(
        withCursor({ worldId }, cursor),
      ),
    enabled,
  );
}

// 장수 동향(scope all: 평판 사건 + 공개 국가 사건)과 중원 정세(scope world: 국가 사건만). 같은 procedure의 다른 입력이다.
type ActivityPeriod = { year: number; month: number };

function useActivity(
  worldId: string,
  scope: 'all' | 'world' | 'biography',
  period?: ActivityPeriod,
  nationId?: number,
  enabled = true,
) {
  const trpc = useTRPC();
  const input = { worldId, scope, ...(period ? { period } : {}), ...(nationId === undefined ? {} : { nationId }) };
  return useCursorPages(
    trpc.records.activity.queryKey(input),
    (cursor) => trpcClient.records.activity.query(withCursor(input, cursor)),
    enabled,
  );
}

export function SeasonNationChronicle({ worldId, nationId }: { worldId: string; nationId: number }) {
  const [open, setOpen] = useState(false);
  const query = useActivity(worldId, 'world', undefined, nationId, open);
  const items = (query.data?.pages ?? []).flatMap(({ items }) => items.filter((item) => item.source === 'nation'));
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>국가열전</summary>
      {open && (
        <>
          {query.isPending ? <LoadingState /> : null}
          {query.isError ? (
            <QueryError
              error={query.error}
              notFound="국가 기록을 찾을 수 없습니다"
              onRetry={() => void query.refetch()}
            />
          ) : null}
          {query.isSuccess &&
            (items.length ? (
              <ol className={styles.lines}>
                {items.map(({ id, year, month, text }) => (
                  <li key={id}>
                    <span className={styles.date}>{formatYearMonth({ year, month })}</span> {text}
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState title="공개 사건 기록이 없습니다" />
            ))}
          <MoreButton query={query} />
        </>
      )}
    </details>
  );
}

function useBattles(worldId: string) {
  const trpc = useTRPC();
  return useCursorPages(trpc.records.battles.queryKey({ worldId }), (cursor) =>
    trpcClient.records.battles.query(withCursor({ worldId }, cursor)),
  );
}

interface RecordPage {
  items: unknown[];
  nextCursor: string | null;
}

// 기록 한 종류를 보여 준다. 최신순 30개씩 받고 더 보기로 이어 받는다. 판 안에서 늘어나며 다른 화면으로 가지 않는다.
export function RecordList({
  kind,
  worldId,
  clock,
  nations,
  cities = [],
  nationId,
  compact = false,
  worldLines = true,
}: {
  kind: RecordKind;
  worldId: string;
  clock: Clock;
  nations: readonly MapNation[];
  // 중원 정세 글줄의 도시 이름. 없으면 도시 번호로 쓴다.
  cities?: readonly Pick<MapCity, 'key' | 'name'>[];
  /** 국가 기록을 볼 때 지금 소속 나라. 재야면 null, 아직 모르면 비운다. */
  nationId?: number | null | undefined;
  compact?: boolean;
  // 연감 달마다 앞 달과 견준 영토 글줄과 월단평 머리글을 쓸지. 서버 사건(WorldFeed)이 있으면 끈다.
  worldLines?: boolean;
}) {
  const enabled = kind !== 'nation' || nationId !== null;
  const query = useRecords(kind, worldId, enabled, nationId);
  if (!enabled) return <EmptyState title="소속 국가가 없습니다" />;
  if (query.isPending) return <LoadingState />;
  if (query.isError) {
    if (errorCode(query.error) === 'NOT_FOUND' && kind !== 'world') return <NoGeneral worldId={worldId} />;
    return <QueryError error={query.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void query.refetch()} />;
  }
  const pages = compact
    ? [{ items: query.data.pages.flatMap((page) => page.items).slice(0, MAIN_RECORD_LINES) }]
    : query.data.pages;
  const body = renderRecords(kind, pages, clock, nations, cities, compact, worldLines);
  return (
    <TextEntityScope worldId={worldId}>
      <div className={compact ? `${styles.records} ${styles.compact}` : styles.records} data-record-kind={kind}>
        {kind === 'nation' && !compact ? <NationChronicle worldId={worldId} nationId={nationId} /> : null}
        {body ?? <EmptyState title={emptyText[kind]} />}
        {compact ? <MoreLink worldId={worldId} tab={kind} /> : <MoreButton query={query} />}
      </div>
    </TextEntityScope>
  );
}

function NationChronicle({ worldId, nationId }: { worldId: string; nationId: number | null | undefined }) {
  const trpc = useTRPC();
  const query = useCursorPages([...trpc.records.nationEvents.queryKey({ worldId }), nationId ?? null], (cursor) =>
    trpcClient.records.nationEvents.query(withCursor({ worldId }, cursor)),
  );
  if (query.isPending) return <p role="status">국가 사건을 불러오는 중…</p>;
  if (query.isError)
    return (
      <QueryError error={query.error} notFound="국가 기록을 찾을 수 없습니다" onRetry={() => void query.refetch()} />
    );
  const items = query.data.pages.flatMap(({ items }) => items);
  if (!items.length) return null;
  return (
    <details>
      <summary>국가 사건</summary>
      <ol className={styles.lines}>
        {items.map(({ id, year, month, text }) => (
          <li key={id} className={styles.line}>
            <span className={`num ${styles.date}`}>{formatYearMonth({ year, month })}</span>
            <span className={styles.text}>
              <Rich text={text} />
            </span>
          </li>
        ))}
      </ol>
      <MoreButton query={query} />
    </details>
  );
}

interface PagedQuery {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  fetchNextPage: () => Promise<unknown>;
}

// 다음 30개를 이어 받는 단추와 그 실패 안내. 받은 줄은 그대로 두고 아래에 붙인다.
function MoreButton({ query }: { query: PagedQuery }) {
  return (
    <>
      {query.isFetchNextPageError ? <p className={styles.error}>다음 기록을 불러오지 못했습니다.</p> : null}
      {query.hasNextPage ? (
        <button
          type="button"
          className={styles.more}
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {query.isFetchingNextPage ? '불러오는 중' : '더 보기'}
        </button>
      ) : null}
    </>
  );
}

const emptyText: Record<RecordKind, string> = {
  general: '아직 기록이 없습니다',
  nation: '국가 기록이 아직 없습니다. 월간 정산 뒤에 쌓입니다',
  world: '중원 정세가 아직 없습니다. 월간 정산 뒤에 쌓입니다',
};

type Pages = Array<{ items: unknown[] }>;

function renderRecords(
  kind: RecordKind,
  pages: Pages,
  clock: Clock,
  nations: readonly MapNation[],
  cities: readonly Pick<MapCity, 'key' | 'name'>[],
  compact: boolean,
  worldLines: boolean,
) {
  if (kind === 'general') {
    const items = pages.flatMap((page) => page.items as GeneralItem[]);
    if (items.length === 0) return null;
    return <GeneralLogList items={items} clock={clock} />;
  }
  if (kind === 'nation') {
    const items = pages.flatMap((page) => page.items as NationItem[]);
    if (items.length === 0) return null;
    return <NationHistoryTable items={items} clock={clock} />;
  }
  const items = pages.flatMap((page) => page.items as WorldItem[]);
  if (items.length === 0) return null;
  return <WorldHistoryList items={items} nations={nations} cities={cities} compact={compact} lines={worldLines} />;
}

interface GeneralItem {
  id: string;
  tick: number;
  commandKey: string;
  kind: string;
  text: string;
  createdAt?: string;
}
interface NationItem {
  tick: number;
  nationId: number;
  cities: number;
  generals: number;
  gold: number;
  rice: number;
}

function outcomeText(text: string) {
  return text.split(/(성공|실패)(?=[ :.,·]|$)/u).map((part, index) =>
    index % 2 === 0 ? (
      <Rich key={index} text={part} />
    ) : (
      <strong key={index} className={part === '실패' ? styles.failedOutcome : styles.successfulOutcome}>
        {part}
      </strong>
    ),
  );
}

type BattlePhase = NonNullable<BattleItem['phases']>[number];

// 교전 단계 한 줄. 누가 얼마나 잃었고 무엇이 발동했는지 풀어 쓴다.
function battlePhaseText(phase: BattlePhase): string {
  const target = phase.opponent ? `${phase.opponent.replace(/^.+?(?= 부곡\d+$|$)/, displayName)} 상대, ` : '';
  const sniped = [phase.attackerSniped ? '공격 측 저격' : '', phase.defenderSniped ? '수비 측 저격' : ''];
  if (phase.kind === 'hold') return target + ['수비 측 교전 저지', ...sniped].filter(Boolean).join(', ');
  const tactic = (side: string, used: BattlePhase['attackerTactic']) =>
    used ? `${side} ${used.name} ${used.success ? '성공' : '실패'}` : '';
  return (
    target +
    [
      `${phase.kind === 'volley' ? '선제 사격' : '교전'}에서 공격 측 ${n(phase.attackerLoss)}명, 수비 측 ${n(phase.defenderLoss)}${phase.opponent === '성벽' ? '' : '명'} 피해`,
      phase.attackerEvaded ? '공격 측 회피' : '',
      phase.defenderEvaded ? '수비 측 회피' : '',
      phase.attackerCritical ? '공격 측 필살' : '',
      phase.defenderCritical ? '수비 측 필살' : '',
      tactic('공격 측', phase.attackerTactic),
      tactic('수비 측', phase.defenderTactic),
      ...(phase.attackerTraits ?? []).map((trait) => `공격 측 ${trait}`),
      ...(phase.defenderTraits ?? []).map((trait) => `수비 측 ${trait}`),
      ...sniped,
    ]
      .filter(Boolean)
      .join(', ')
  );
}

export function GeneralLogList({ items, clock }: { items: readonly GeneralItem[]; clock: Clock }) {
  return (
    <ol className={styles.lines}>
      {items.map((item) => (
        <li key={item.id} className={styles.line} data-log-kind={item.kind}>
          <span className={`num ${styles.date}`}>{logDateOf(item.tick, clock)}</span>
          <LogKindIcon kind={item.kind} />
          {item.kind === 'failure' ? <Tag tone="danger">실패</Tag> : null}
          <span className={styles.text}>
            {/* 기록 글은 자기 칸에 둔다. 뒤의 시각과 글자가 섞이지 않아 글 그대로 찾을 수 있다(e2e messages). */}
            <span>{outcomeText(item.text)}</span>
            {clockOf(item.createdAt) ? (
              <time className={`num ${styles.clock}`} dateTime={item.createdAt} title="실행 시각 (한국 표준시)">
                {clockOf(item.createdAt)}
              </time>
            ) : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

function NationHistoryTable({ items, clock }: { items: readonly NationItem[]; clock: Clock }) {
  return (
    <div className={styles.tableScroll}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">연월</th>
            <th scope="col" className="num">
              속령
            </th>
            <th scope="col" className="num">
              장수
            </th>
            <th scope="col" className="num">
              국고
            </th>
            <th scope="col" className="num">
              군량
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => {
            const older = items[i + 1];
            return (
              <tr key={item.tick}>
                <td className={`num ${styles.dateCell}`}>{dateOf(item.tick, clock)}</td>
                <td className="num">
                  {n(item.cities)} {older ? <ValueDelta value={item.cities - older.cities} /> : null}
                </td>
                <td className="num">
                  {n(item.generals)} {older ? <ValueDelta value={item.generals - older.generals} /> : null}
                </td>
                <td className="num">
                  {n(item.gold)} {older ? <ValueDelta value={item.gold - older.gold} /> : null}
                </td>
                <td className="num">
                  {n(item.rice)} {older ? <ValueDelta value={item.rice - older.rice} /> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 연감 목록. 기록 화면의 월별 세력은 달마다 세력 크기만(lines=false) 보인다.
// 서버 사건 조회(records.activity)를 못 쓸 때만 중원 정세가 이 목록으로 돌아와, 달마다 앞 달과 도시 소유를 견주어
// 글줄을 만든다(compact). 이때는 글줄만 보인다.
export function WorldHistoryList({
  items,
  nations,
  cities = [],
  compact = false,
  lines: withLines = true,
}: {
  items: readonly WorldItem[];
  nations: readonly MapNation[];
  cities?: readonly Pick<MapCity, 'key' | 'name'>[];
  compact?: boolean;
  lines?: boolean;
}) {
  const byId = new Map(nations.map((nation) => [nation.id, nation]));
  const cityName = new Map(cities.map((city) => [city.key, city.name]));
  const names = {
    nation: (id: number) => byId.get(id)?.name,
    city: (key: number) => cityName.get(key) ?? `도시 ${key}`,
  };
  const months = items.map((item, i) => ({
    item,
    lines: withLines
      ? [...(item.review ? [`월단평: ${item.review.headline}`] : []), ...worldEvents(item, items[i + 1], names)]
      : [],
  }));
  const shown = compact ? months.filter((month) => month.lines.length > 0) : months;
  // 불러온 달에 변화가 하나도 없으면 가장 최근 달의 세력 수만 한 줄로 쓴다.
  if (shown.length === 0 && months[0]) {
    const latest = months[0].item;
    return (
      <ol className={styles.lines}>
        <li className={styles.yearbook}>
          <span className={`num ${styles.date}`}>
            {latest.year}년 {latest.month}월
          </span>
          <span className={styles.text}>
            영토 변화 없음, 세력 {latest.nations.filter((x) => x.cities > 0).length}곳, 공백지{' '}
            {latest.cities.filter((city) => city.nationId === null).length}성
          </span>
        </li>
      </ol>
    );
  }
  return (
    <ol className={styles.lines}>
      {shown.map(({ item, lines }) => {
        const ranked = [...item.nations].filter((x) => x.cities > 0).sort((a, b) => b.cities - a.cities);
        const empty = item.cities.filter((city) => city.nationId === null).length;
        return (
          <li key={item.tick} className={styles.yearbook} data-world-month={`${item.year}-${item.month}`}>
            <span className={`num ${styles.date}`}>
              {item.year}년 {item.month}월
            </span>
            {lines.length > 0 ? (
              <span className={styles.events}>
                {lines.map((line) => (
                  <span
                    key={line}
                    className={styles.event}
                    data-testid={line.startsWith('월단평:') ? 'world-review-headline' : undefined}
                  >
                    {line.startsWith('월단평:') ? <LogKindIcon kind="review" /> : null}
                    <Rich text={line} />
                  </span>
                ))}
              </span>
            ) : null}
            {compact ? null : (
              <span className={styles.nations}>
                {ranked.map((entry) => {
                  const nation = byId.get(entry.nationId);
                  return (
                    <span key={entry.nationId} className={styles.nationEntry}>
                      <NationBadge name={nation?.name ?? `국가 ${entry.nationId}`} color={nation?.color ?? null} />
                      <span className="num">
                        {entry.cities}성 {entry.generals}명
                        {'power' in entry && typeof entry.power === 'number'
                          ? `, 국력 ${entry.power.toLocaleString('ko-KR')}`
                          : ''}
                      </span>
                    </span>
                  );
                })}
                <span className={styles.nationEntry}>공백지 {empty}성</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// 달마다 묶은 사건 글줄. 장수 동향은 줄 앞에 소속 국가 이름표를 붙인다.
function FeedList({
  lines,
  testId,
  monthOnly = false,
}: {
  lines: readonly FeedLine[];
  testId: string;
  // 장수 동향은 원작처럼 달만(3월), 중원 정세는 해와 달(184년 3월)을 줄 앞에 쓴다.
  monthOnly?: boolean;
}) {
  return (
    <ol className={styles.lines} data-testid={testId}>
      {lines.map((line) => (
        <li
          key={line.key}
          className={styles.line}
          data-feed-source={line.source}
          data-feed-kind={line.kind}
          data-testid={line.source === 'review' ? 'world-review-headline' : undefined}
        >
          <span className={`num ${styles.date}`}>
            {monthOnly ? `${line.month}월` : `${line.year}년 ${line.month}월`}
          </span>
          <LogKindIcon kind={line.kind} />
          <span className={styles.text}>
            {line.nation ? <NationBadge name={line.nation.name} color={line.nation.color} /> : null}
            {line.nation ? ' ' : null}
            <Rich
              text={line.text}
              actor={
                line.portrait
                  ? {
                      kind: 'general',
                      name: line.portrait.name,
                      portraitId: line.portrait.id,
                      color: line.nation?.color ?? null,
                    }
                  : undefined
              }
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

const feedClass = (compact: boolean) => (compact ? `${styles.records} ${styles.compact}` : styles.records);

// 장수 동향 (원작 메인 첫 칸). 온 세상 장수의 공개 평판 사건과 건국·멸망·선전포고·점령을 최신순으로 쓴다.
export function ActivityFeed({
  worldId,
  compact = false,
  biography = false,
  period,
}: {
  worldId: string;
  compact?: boolean;
  biography?: boolean;
  period?: ActivityPeriod | undefined;
}) {
  const query = useActivity(worldId, biography ? 'biography' : 'all', period);
  if (query.isPending) return <LoadingState />;
  if (query.isError)
    return <QueryError error={query.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void query.refetch()} />;
  const lines = flattenPages(query.data.pages, activityKey).map(activityLine);
  return (
    <TextEntityScope worldId={worldId}>
      <div className={feedClass(compact)} data-record-kind="activity">
        {lines.length > 0 ? (
          <FeedList lines={compact ? lines.slice(0, MAIN_RECORD_LINES) : lines} testId="activity-feed" monthOnly />
        ) : (
          <EmptyState title={biography ? '열전에 기록된 임관, 임명, 전공이 없습니다' : '장수 동향이 아직 없습니다'} />
        )}
        {compact ? <MoreLink worldId={worldId} tab="activity" /> : <MoreButton query={query} />}
      </div>
    </TextEntityScope>
  );
}

// 중원 정세 (원작 메인 셋째 칸). 서버가 남긴 국가 사건 문장을 최신순으로 쓰고, 그 사이에 월단평 머리글을 끼운다.
// 사건 조회를 못 쓰면(옛 서버·꺼진 기능·오류) 예전처럼 연감 두 달을 견준 글줄로 돌아간다.
export function WorldFeed({
  worldId,
  clock,
  nations,
  cities = [],
  compact = false,
}: {
  worldId: string;
  clock: Clock;
  nations: readonly MapNation[];
  cities?: readonly Pick<MapCity, 'key' | 'name'>[];
  compact?: boolean;
}) {
  const events = useActivity(worldId, 'world');
  const yearbook = useRecords('world', worldId, true);
  if (events.isError)
    return <RecordList kind="world" worldId={worldId} clock={clock} nations={nations} cities={cities} compact />;
  if (events.isPending) return <LoadingState />;
  const months = yearbook.data?.pages.flatMap((page) => page.items as WorldItem[]) ?? [];
  const lines = worldTimeline(
    flattenPages(events.data.pages, activityKey).map(activityLine),
    reviewLines(months),
    events.hasNextPage,
  );
  const latest = months[0];
  return (
    <TextEntityScope worldId={worldId}>
      <div className={feedClass(compact)} data-record-kind="world-events">
        {lines.length > 0 ? (
          <FeedList lines={compact ? lines.slice(0, MAIN_RECORD_LINES) : lines} testId="world-feed" />
        ) : compact && latest ? (
          <ol className={styles.lines}>
            <li className={styles.yearbook}>
              <span className={`num ${styles.date}`}>
                {latest.year}년 {latest.month}월
              </span>
              <span className={styles.text}>{yearbookSummary(latest)}</span>
            </li>
          </ol>
        ) : compact && yearbook.isPending ? (
          <LoadingState />
        ) : (
          <EmptyState title="중원 정세 사건이 아직 없습니다" />
        )}
        {compact ? <MoreLink worldId={worldId} tab="world" /> : <MoreButton query={events} />}
      </div>
    </TextEntityScope>
  );
}

// 전투 기록 (기록 화면 탭). 내 장수가 치르거나 받은 교전 보고를 최신순으로 쓴다.
export function BattleList({ worldId }: { worldId: string }) {
  const query = useBattles(worldId);
  if (query.isPending) return <LoadingState />;
  if (query.isError) {
    if (errorCode(query.error) === 'NOT_FOUND') return <NoGeneral worldId={worldId} />;
    return <QueryError error={query.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void query.refetch()} />;
  }
  const items = flattenPages(query.data.pages, battleKey);
  return (
    <TextEntityScope worldId={worldId}>
      <div className={styles.records} data-record-kind="battles">
        {items.length > 0 ? (
          <ol className={styles.lines}>
            {items.map((item) => (
              <li key={battleKey(item)} className={styles.line} data-battle-tick={item.tick}>
                <span className={`num ${styles.date}`}>{formatYearMonth(item.gameDate)}</span>
                <span className={styles.text}>
                  <LogKindIcon kind="battle" />
                  <Portrait id={item.portraitId} name="공격 장수" variant="icon" size={20} decorative />{' '}
                  <Rich text={battleText(item.text)} />
                </span>
                {item.phases?.length ? (
                  <details>
                    <summary>교전 단계</summary>
                    <ol>
                      {item.phases.map((phase, index) => (
                        <li key={index}>{battlePhaseText(phase)}</li>
                      ))}
                    </ol>
                  </details>
                ) : null}
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState title="전투 기록이 아직 없습니다" />
        )}
        <MoreButton query={query} />
      </div>
    </TextEntityScope>
  );
}
