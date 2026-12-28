import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { QueryError } from '../game/QueryState';
import { useHome, useWorldId, useWorldMap, useWorldSummary } from '../game/queries';
import { IntelRecordsTab } from '../intel/IntelRecordsTab';
import { CityLore } from '../lore/CityLore';
import { CityInfo } from '../main/CityInfo';
import { NationDelegation } from '../main/NationDelegation';
import {
  capitalNameOf,
  NationExtras,
  NationFinanceGrid,
  NationNpcPolicy,
  NationRestrictions,
  NationSummaryGrid,
  NationTables,
  useNation,
  useNationPower,
} from '../main/NationInfo';
import { Panel } from '../main/Panel';
import { RecruitmentNotice } from '../main/RecruitmentNotice';
import {
  ActivityFeed,
  BattleList,
  RECORD_LABELS,
  RecordList,
  WorldFeed,
  type FeedKind,
  type RecordKind,
} from '../main/Records';
import { MapLegend, WorldMap } from '../main/WorldMap';
import { MonthlyReview } from '../review/MonthlyReview';
import { TimelapsePanel } from '../timelapse/TimelapsePanel';
import { pigmentHex } from '../ui/color';
import { NationBadge } from '../ui/NationBadge';
import { EmptyState, LoadingState } from '../ui/States';
import styles from './WorldPages.module.css';

// 직접 주소로 들어오는 보조 화면들. 메인 작업 화면의 부품을 그대로 쓰며, 메인에서 하는 조작을 대신하지 않는다.

const backToMain = (worldId: string, city?: number) => (
  <Link to="/w/$worldId" params={{ worldId }} search={city === undefined ? {} : { city }} className={styles.back}>
    메인에서 보기
  </Link>
);

// /w/:worldId/map: 지도를 크게 본다. 도시를 고르면 아래에 그 도시 정보가 나온다.
export function MapPage() {
  const worldId = useWorldId();
  const map = useWorldMap(worldId);
  const home = useHome(worldId);
  const [selected, setSelected] = useState<number | null>(null);
  const myCityKey = home.data?.general.cityKey ?? null;
  const cityKey = selected ?? myCityKey;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>지도</h1>
        {backToMain(worldId, cityKey ?? undefined)}
      </header>
      {map.data ? (
        <>
          <Panel title="중원 지도" flush>
            <div className={styles.mapBody}>
              <WorldMap
                operationalMap={map.data.operationalMap}
                cities={map.data.cities}
                nations={map.data.nations}
                myCityKey={myCityKey}
                selectedKey={cityKey}
                onSelect={setSelected}
                generals={map.data.generals}
              />
              <MapLegend cities={map.data.cities} nations={map.data.nations} />
            </div>
          </Panel>
          {map.data.conflicts?.length ? (
            <Panel title="분쟁 현황">
              {map.data.conflicts.map(({ cityKey: key, cityName, shares }) => (
                <section key={key}>
                  <button type="button" onClick={() => setSelected(key)}>
                    {cityName}
                  </button>
                  <ul>
                    {shares.map(({ id, name, color, percent }) => (
                      <li key={id}>
                        <span>
                          {name} {percent.toFixed(1)}%
                        </span>{' '}
                        <meter
                          min={0}
                          max={100}
                          value={percent}
                          aria-label={`${name} 공략 지분`}
                          style={{ ['--meter' as string]: pigmentHex(color) }}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </Panel>
          ) : null}
          {cityKey !== null ? (
            <Panel title="도시 정보">
              <CityInfo worldId={worldId} cityKey={cityKey} nations={map.data.nations} onSelectCity={setSelected} />
            </Panel>
          ) : null}
        </>
      ) : map.isError ? (
        <QueryError error={map.error} notFound="월드를 찾을 수 없습니다" onRetry={() => void map.refetch()} />
      ) : (
        <LoadingState />
      )}
    </section>
  );
}

// /w/:worldId/city/:cityKey: 도시 하나의 정보와 주둔 장수.
export function CityPage({ cityKeyParam }: { cityKeyParam: string }) {
  const worldId = useWorldId();
  const map = useWorldMap(worldId);
  const navigate = useNavigate();
  const cityKey = /^[1-9][0-9]{0,9}$/.test(cityKeyParam) ? Number(cityKeyParam) : null;
  const name = cityKey === null ? undefined : map.data?.cities.find((city) => city.key === cityKey)?.name;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>{name ? `도시 정보: ${name}` : '도시 정보'}</h1>
        {cityKey !== null ? backToMain(worldId, cityKey) : null}
      </header>
      {cityKey === null ? (
        <EmptyState title="도시 번호가 올바르지 않습니다" />
      ) : (
        <Panel title="도시 정보">
          <CityInfo
            worldId={worldId}
            cityKey={cityKey}
            nations={map.data?.nations ?? []}
            onSelectCity={(key) =>
              void navigate({ to: '/w/$worldId/city/$cityKey', params: { worldId, cityKey: String(key) } })
            }
          />
        </Panel>
      )}
      {name ? <CityLore worldId={worldId} cityName={name} /> : null}
    </section>
  );
}

// /w/:worldId/nation/:nationId: 국가 요약과 소유 도시·소속 장수 표. 다른 국가는 공개 범위만.
export function NationPage({ nationIdParam }: { nationIdParam: string }) {
  const worldId = useWorldId();
  const map = useWorldMap(worldId);
  const nationId = /^[1-9][0-9]{0,9}$/.test(nationIdParam) ? Number(nationIdParam) : null;
  const nation = useNation(worldId, nationId ?? 1, nationId !== null);
  const power = useNationPower(worldId, nationId);
  // 수도는 지도 응답에 모든 국가 것이 있다 (원작 세력일람의 [수도]).
  const capital = nationId === null ? undefined : capitalNameOf(map.data, nationId);
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>{nation.data ? `국가 정보: ${nation.data.name}` : '국가 정보'}</h1>
        {backToMain(worldId)}
      </header>
      {nationId === null ? (
        <EmptyState title="국가 번호가 올바르지 않습니다" />
      ) : nation.data ? (
        <>
          <Panel title="국가 요약">
            <div className={styles.nationHead}>
              <NationBadge name={nation.data.name} color={nation.data.color} />
            </div>
            <NationSummaryGrid
              nation={nation.data}
              capitalName={capital}
              generals={nation.data.generals}
              power={power}
            />
            {/* 소속국은 다음 세금·세곡과 봉급·순수입 예상을 함께 본다 (INT-26). */}
            <NationFinanceGrid nation={nation.data} />
            <NationRestrictions worldId={worldId} nation={nation.data} />
            <NationNpcPolicy worldId={worldId} nation={nation.data} />
            <NationDelegation key={`delegation:${worldId}:${nation.data.id}`} worldId={worldId} nation={nation.data} />
            <RecruitmentNotice key={`${worldId}:${nation.data.id}`} worldId={worldId} nation={nation.data} />
            <NationExtras worldId={worldId} nation={nation.data} />
          </Panel>
          <Panel title="소유 도시와 소속 장수">
            <NationTables worldId={worldId} nationId={nationId} />
          </Panel>
        </>
      ) : nation.isError ? (
        <QueryError error={nation.error} notFound="없는 국가입니다" onRetry={() => void nation.refetch()} />
      ) : (
        <LoadingState />
      )}
    </section>
  );
}

type RecordTab = RecordKind | FeedKind | 'timelapse' | 'intel';

const RECORD_TABS: Array<{ kind: RecordTab; label: string }> = [
  { kind: 'general', label: '내 장수' },
  { kind: 'battles', label: '전투 기록' },
  { kind: 'nation', label: '국가 역사' },
  { kind: 'activity', label: '장수 동향' },
  { kind: 'world', label: '월드 정세' },
  { kind: 'timelapse', label: '영토 재생' },
  { kind: 'intel', label: '첩보 기록' },
];

// /w/:worldId/records?tab=: 기록을 넓게 이어 본다. 메인 아래 기록 칸과 같은 목록이다.
// 국가 역사(월별 국가 수치)는 메인 기록 줄에서 빠진 뒤로 여기서 본다 (D-085).
// 장수 동향·전투 기록은 서버 사건 조회(records.activity·records.battles)를 30개씩 이어 받는다 (INT-26).
// 영토 재생 탭은 월간 영토 기록을 오래된 달부터 지도로 다시 본다 (T4-36).
export function RecordsPage({ tab, city }: { tab: RecordTab; city?: number }) {
  const worldId = useWorldId();
  const summary = useWorldSummary(worldId);
  const map = useWorldMap(worldId);
  const home = useHome(worldId);
  const [activityMonth, setActivityMonth] = useState('');
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(activityMonth);
  const activityPeriod = match ? { year: Number(match[1]), month: Number(match[2]) } : undefined;
  const label = RECORD_TABS.find((entry) => entry.kind === tab)!.label;
  const nations = map.data?.nations ?? [];
  const cities = map.data?.cities ?? [];
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1>기록: {label}</h1>
        {backToMain(worldId, city)}
      </header>
      <nav className={styles.tabs} aria-label="기록 종류">
        {RECORD_TABS.map((entry) => (
          <Link
            key={entry.kind}
            to="/w/$worldId/records"
            params={{ worldId }}
            search={{ tab: entry.kind, ...(city === undefined ? {} : { city }) }}
            className={styles.tab}
            aria-current={entry.kind === tab ? 'page' : undefined}
          >
            {entry.label}
          </Link>
        ))}
      </nav>
      {tab === 'timelapse' ? (
        <Panel title="영토 재생">
          <TimelapsePanel key={worldId} worldId={worldId} />
        </Panel>
      ) : tab === 'intel' ? (
        <Panel title="첩보 기록">
          <IntelRecordsTab key={worldId} worldId={worldId} cities={cities} />
        </Panel>
      ) : tab === 'activity' ? (
        <Panel title={RECORD_LABELS.activity}>
          <label>
            기록 연월
            <input type="month" value={activityMonth} onChange={(event) => setActivityMonth(event.target.value)} />
          </label>
          {activityMonth ? (
            <button type="button" onClick={() => setActivityMonth('')}>
              전체 기간
            </button>
          ) : null}
          <ActivityFeed key={worldId} worldId={worldId} period={activityPeriod} />
        </Panel>
      ) : tab === 'battles' ? (
        <Panel title={RECORD_LABELS.battles}>
          <BattleList key={worldId} worldId={worldId} />
        </Panel>
      ) : tab === 'world' ? (
        <>
          <Panel title={RECORD_LABELS.world}>
            <MonthlyReview key={worldId} worldId={worldId} />
            <WorldFeed
              key={`feed-${worldId}`}
              worldId={worldId}
              clock={summary.data}
              nations={nations}
              cities={cities}
            />
          </Panel>
          {/* 달마다 세력 크기. 사건 글줄은 위 중원 정세에 있어 여기서는 쓰지 않는다. */}
          <Panel title="월별 세력">
            <RecordList
              key={tab}
              kind="world"
              worldId={worldId}
              clock={summary.data}
              nations={nations}
              cities={cities}
              worldLines={false}
            />
          </Panel>
        </>
      ) : (
        <Panel title={RECORD_LABELS[tab]}>
          {/* 국가 기록은 소속 나라를 안 뒤에 부른다. 모르는 채 부르면 앞 나라의 줄이 남을 수 있다. */}
          {tab === 'nation' && home.isPending ? (
            <LoadingState />
          ) : (
            <RecordList
              key={tab}
              kind={tab}
              worldId={worldId}
              clock={summary.data}
              nations={nations}
              cities={cities}
              nationId={home.data ? (home.data.nation?.id ?? null) : undefined}
            />
          )}
          {tab === 'general' && home.data?.general ? (
            <details>
              <summary>내 장수 열전</summary>
              <ActivityFeed key={worldId} worldId={worldId} biography />
            </details>
          ) : null}
        </Panel>
      )}
    </section>
  );
}
