import type { LorePerson } from '@opensamguk/shared/lore';
import { getRouteApi, Link } from '@tanstack/react-router';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { displayName } from '../game/names';
import { Panel } from '../main/Panel';
import { EmptyState, ErrorState, LoadingState } from '../ui/States';
import { useLore } from './loreData';
import styles from './LorePage.module.css';
import {
  EventList,
  LandmarkList,
  PersonArticle,
  PersonLink,
  PlaceLink,
  SiteArticle,
  TermList,
  YearList,
} from './LoreParts';
import { findPerson, findSite, INITIAL_FILTERS, initialOf, lifeText, LORE_TABS, matches } from './loreView';

// 사료집 (D-120). 역사 자료만 보여 주고 이 월드의 상태는 읽지 않는다. 누가 등장했는지도 말하지 않는다.
const route = getRouteApi('/w/$worldId/lore');
const PAGE = 60;

type Loading = { isError: boolean; refetch: () => unknown };
/** 자료가 모두 오면 그린다. 하나라도 못 부르면 다시 부르는 단추를 낸다. */
function Ready({ of, children }: { of: Array<Loading & { data: unknown }>; children: () => ReactNode }) {
  if (of.every((query) => query.data !== undefined)) return <>{children()}</>;
  const failed = of.filter((query) => query.isError);
  if (failed.length === 0) return <LoadingState />;
  return (
    <ErrorState title="사료를 불러오지 못했습니다" onRetry={() => failed.forEach((query) => void query.refetch())} />
  );
}

/** 긴 목록은 60개씩 편다. 거르는 값이 바뀌면 key로 처음부터 센다. */
function Paged<T>({ rows, children }: { rows: readonly T[]; children: (shown: readonly T[]) => ReactNode }) {
  const [count, setCount] = useState(PAGE);
  return (
    <>
      {children(rows.slice(0, count))}
      {rows.length > count ? (
        <button
          type="button"
          className={`${styles.more} kit-button`}
          data-kind="secondary"
          onClick={() => setCount(count + PAGE)}
        >
          {rows.length - count}개 더 보기
        </button>
      ) : null}
    </>
  );
}

function PeopleNames({
  worldId,
  names,
  people,
}: {
  worldId: string;
  names: readonly string[];
  people: Record<string, LorePerson>;
}) {
  return (
    <Paged rows={names}>
      {(shown) => (
        <ul className={styles.names}>
          {shown.map((name) => (
            <li key={name}>
              <PersonLink worldId={worldId} name={name}>
                {displayName(name)}
                <span className={styles.meta}>{people[name] ? lifeText(people[name]) : ''}</span>
              </PersonLink>
            </li>
          ))}
        </ul>
      )}
    </Paged>
  );
}

function PeopleTab({ worldId, name }: { worldId: string; name: string | undefined }) {
  const people = useLore('people');
  const intros = useLore('intros');
  const events = useLore('events');
  const [letter, setLetter] = useState<string | null>(null);
  const [withIntro, setWithIntro] = useState(true);
  return (
    <Ready of={[people, intros, events]}>
      {() => {
        const all = people.data!;
        const found = name === undefined ? [] : findPerson(all, name);
        const names = Object.keys(all).filter(
          (key) => (!withIntro || Object.hasOwn(intros.data!, key)) && (letter === null || initialOf(key) === letter),
        );
        return (
          <>
            {name === undefined ? null : found.length === 0 ? (
              <EmptyState title={`${displayName(name)}의 사료가 없습니다`}>
                직접 만든 장수는 사료집에 없습니다.
              </EmptyState>
            ) : (
              found.map((key) => (
                <Panel key={key} title={displayName(key)}>
                  <PersonArticle
                    worldId={worldId}
                    name={key}
                    person={all[key]!}
                    intro={intros.data![key]}
                    events={events.data!.filter((event) => event.people.includes(key))}
                    known={(other) => Object.hasOwn(all, other)}
                  />
                </Panel>
              ))
            )}
            <Panel title={`인물 ${names.length.toLocaleString('ko-KR')}명`}>
              <div className={styles.filters} role="group" aria-label="첫 글자">
                {INITIAL_FILTERS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={styles.letter}
                    aria-pressed={letter === item}
                    onClick={() => setLetter(letter === item ? null : item)}
                  >
                    {item}
                  </button>
                ))}
                <button
                  type="button"
                  className={styles.letter}
                  aria-pressed={withIntro}
                  onClick={() => setWithIntro(!withIntro)}
                >
                  소개 글이 있는 인물만
                </button>
              </div>
              <PeopleNames key={`${letter} ${withIntro}`} worldId={worldId} names={names} people={all} />
            </Panel>
          </>
        );
      }}
    </Ready>
  );
}

function PlacesTab({ worldId, name }: { worldId: string; name: string | undefined }) {
  const sites = useLore('sites');
  const landmarks = useLore('landmarks');
  const [province, setProvince] = useState('');
  return (
    <Ready of={[sites, landmarks]}>
      {() => {
        const all = Object.entries(sites.data!);
        const found = name === undefined ? undefined : findSite(sites.data!, name);
        const provinces = [...new Set(all.map(([, site]) => site.province))].sort((a, b) => a.localeCompare(b, 'ko'));
        const shown = all
          .filter(([, site]) => province === '' || site.province === province)
          .sort(([, a], [, b]) => a.name.localeCompare(b.name, 'ko'));
        return (
          <>
            {name === undefined ? null : found ? (
              <Panel title={found[1].name}>
                <SiteArticle site={found[1]} landmarks={landmarks.data!.filter((row) => row.site === found[0])} />
              </Panel>
            ) : (
              <EmptyState title={`${name}의 사료가 없습니다`} />
            )}
            <Panel title={`도시와 거점 ${shown.length}곳`}>
              <div className={styles.filters}>
                <label>
                  주{' '}
                  <select className="kit-input" value={province} onChange={(event) => setProvince(event.target.value)}>
                    <option value="">모두</option>
                    {provinces.map((item) => (
                      <option key={item}>{item}</option>
                    ))}
                  </select>
                </label>
              </div>
              <Paged key={province} rows={shown}>
                {(rows) => (
                  <ul className={styles.names}>
                    {rows.map(([id, site]) => (
                      <li key={id}>
                        <PlaceLink worldId={worldId} name={site.name}>
                          {site.name}
                          <span className={styles.meta}>{site.commandery}</span>
                        </PlaceLink>
                      </li>
                    ))}
                  </ul>
                )}
              </Paged>
            </Panel>
          </>
        );
      }}
    </Ready>
  );
}

function YearsTab() {
  const years = useLore('chronology');
  const [decade, setDecade] = useState('');
  return (
    <Ready of={[years]}>
      {() => {
        const of = (year: number) => String(Math.floor(year / 10) * 10);
        const rows = years.data!.filter((row) => decade === '' || of(row.year) === decade);
        return (
          <Panel title="연표">
            <div className={styles.filters}>
              <label>
                연대{' '}
                <select className="kit-input" value={decade} onChange={(event) => setDecade(event.target.value)}>
                  <option value="">모두</option>
                  {[...new Set(years.data!.map((row) => of(row.year)))].map((item) => (
                    <option key={item} value={item}>
                      {item}년대
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <YearList years={rows} />
          </Panel>
        );
      }}
    </Ready>
  );
}

function TermsTab({ worldId }: { worldId: string }) {
  const terms = useLore('terms');
  const events = useLore('events');
  const sites = useLore('sites');
  const [kind, setKind] = useState('사건');
  return (
    <Ready of={[terms, events, sites]}>
      {() => (
        <Panel title="용어와 사건">
          <div className={styles.filters} role="group" aria-label="갈래">
            {['사건', ...new Set(terms.data!.map((row) => row.kind).filter((item) => item !== '사건'))].map((item) => (
              <button
                key={item}
                type="button"
                className={styles.letter}
                aria-pressed={kind === item}
                onClick={() => setKind(item)}
              >
                {item}
              </button>
            ))}
          </div>
          {kind === '사건' ? <EventList worldId={worldId} events={events.data!} sites={sites.data!} /> : null}
          <TermList terms={terms.data!.filter((row) => row.kind === kind)} />
        </Panel>
      )}
    </Ready>
  );
}

/** 찾기는 모든 갈래를 함께 본다. 이때만 자료를 모두 부른다. */
function Found({ worldId, query }: { worldId: string; query: string }) {
  const [people, intros, sites, landmarks, years, terms, events] = [
    useLore('people'),
    useLore('intros'),
    useLore('sites'),
    useLore('landmarks'),
    useLore('chronology'),
    useLore('terms'),
    useLore('events'),
  ];
  return (
    <Ready of={[people, intros, sites, landmarks, years, terms, events]}>
      {() => {
        const has = (...fields: Array<string | undefined>) => matches(query, ...fields);
        const names = Object.entries(people.data!)
          .filter(([key, row]) => has(displayName(key), row.courtesy, row.home, intros.data![key]?.text))
          .map(([key]) => key)
          // 이름이 맞는 인물을 글에만 나오는 인물보다 앞에 둔다.
          .sort((a, b) => Number(has(displayName(b))) - Number(has(displayName(a))));
        const places = Object.entries(sites.data!).filter(([, row]) =>
          has(row.name, row.also, row.commandery, row.modern, row.text),
        );
        const rows = {
          landmarks: landmarks.data!.filter((row) => has(row.name, row.text)),
          events: events.data!.filter((row) => has(row.name, row.text)),
          terms: terms.data!.filter((row) => has(row.name, row.text)),
          years: years.data!.filter((row) => has(`${row.year}년`, row.text)),
        };
        const total = names.length + places.length + Object.values(rows).reduce((sum, item) => sum + item.length, 0);
        if (total === 0) return <EmptyState title="찾는 글이 없습니다">다른 낱말로 찾아 보세요.</EmptyState>;
        return (
          <>
            {names.length > 0 ? (
              <Panel title={`인물 ${names.length}명`}>
                <PeopleNames worldId={worldId} names={names} people={people.data!} />
              </Panel>
            ) : null}
            {places.length > 0 ? (
              <Panel title={`도시와 거점 ${places.length}곳`}>
                <Paged rows={places}>
                  {(shown) => (
                    <ul className={styles.names}>
                      {shown.map(([id, site]) => (
                        <li key={id}>
                          <PlaceLink worldId={worldId} name={site.name} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Paged>
              </Panel>
            ) : null}
            {rows.landmarks.length > 0 ? (
              <Panel title={`명승 ${rows.landmarks.length}곳`}>
                <Paged rows={rows.landmarks}>{(shown) => <LandmarkList landmarks={shown} />}</Paged>
              </Panel>
            ) : null}
            {rows.events.length > 0 ? (
              <Panel title={`사건 ${rows.events.length}개`}>
                <EventList worldId={worldId} events={rows.events} sites={sites.data!} />
              </Panel>
            ) : null}
            {rows.terms.length > 0 ? (
              <Panel title={`용어 ${rows.terms.length}개`}>
                <Paged rows={rows.terms}>{(shown) => <TermList terms={shown} />}</Paged>
              </Panel>
            ) : null}
            {rows.years.length > 0 ? (
              <Panel title={`연표 ${rows.years.length}줄`}>
                <Paged rows={rows.years}>{(shown) => <YearList years={shown} />}</Paged>
              </Panel>
            ) : null}
          </>
        );
      }}
    </Ready>
  );
}

export function LorePage() {
  const { worldId } = route.useParams();
  const { tab, name } = route.useSearch();
  return <LoreBook worldId={worldId} tab={tab} name={name} />;
}

export function LoreBook({ worldId, tab, name }: { worldId: string; tab: string; name?: string | undefined }) {
  // 링크로 다른 글을 열면 찾기를 닫는다.
  const place = `${tab} ${name ?? ''}`;
  const [find, setFind] = useState({ place, text: '' });
  const typed = find.place === place ? find.text : '';
  const query = useDeferredValue(typed.trim());
  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <h1>사료집</h1>
        <input
          type="search"
          className={`kit-input ${styles.find}`}
          aria-label="사료 찾기"
          placeholder="이름이나 낱말"
          maxLength={40}
          value={typed}
          onChange={(event) => setFind({ place, text: event.target.value })}
        />
      </header>
      <nav className={styles.tabs} aria-label="사료 갈래">
        {LORE_TABS.map((item) => (
          <Link
            key={item.tab}
            to="/w/$worldId/lore"
            params={{ worldId }}
            search={{ tab: item.tab }}
            className="kit-tab-h"
            aria-current={query === '' && item.tab === tab ? 'page' : undefined}
            onClick={() => setFind({ place, text: '' })}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {query !== '' ? (
        <Found key={query} worldId={worldId} query={query} />
      ) : tab === 'places' ? (
        <PlacesTab worldId={worldId} name={name} />
      ) : tab === 'years' ? (
        <YearsTab />
      ) : tab === 'terms' ? (
        <TermsTab worldId={worldId} />
      ) : (
        <PeopleTab worldId={worldId} name={name} />
      )}
    </div>
  );
}
