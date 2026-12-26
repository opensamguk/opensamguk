import type {
  LoreEvent,
  LoreIntro,
  LoreLandmark,
  LorePerson,
  LoreSite,
  LoreTerm,
  LoreYear,
} from '@opensamguk/shared/lore';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { displayName } from '../game/names';
import { InfoGrid } from '../main/Panel';
import styles from './LorePage.module.css';
import { factText, lifeText } from './loreView';

// 사료집의 글 조각. 사료집 화면과 도시 화면의 사료 칸이 함께 쓴다.
export function PersonLink({ worldId, name, children }: { worldId: string; name: string; children?: ReactNode }) {
  return (
    <Link to="/w/$worldId/lore" params={{ worldId }} search={{ tab: 'people', name }}>
      {children ?? displayName(name)}
    </Link>
  );
}

export function PlaceLink({ worldId, name, children }: { worldId: string; name: string; children?: ReactNode }) {
  return (
    <Link to="/w/$worldId/lore" params={{ worldId }} search={{ tab: 'places', name }}>
      {children ?? name}
    </Link>
  );
}

const Source = ({ children }: { children: ReactNode }) => <p className={styles.meta}>출처: {children}</p>;

export function PersonArticle({
  worldId,
  name,
  person,
  intro,
  events,
  known,
}: {
  worldId: string;
  name: string;
  person: LorePerson;
  intro: LoreIntro | undefined;
  events: readonly LoreEvent[];
  /** 사료집에 있는 인물인지 본다. 있는 이름만 링크로 만든다. */
  known: (name: string) => boolean;
}) {
  const link = (other: string) =>
    known(other) ? (
      <PersonLink key={other} worldId={worldId} name={other} />
    ) : (
      <span key={other}>{displayName(other)}</span>
    );
  const romance = (key: 'sworn' | 'spouse') => (person.romance?.includes(key) ? ' (연의)' : '');
  const source = intro?.source ?? person.source;
  return (
    <article data-lore-person={name}>
      <p className={styles.text}>{intro?.text ?? factText(name, person)}</p>
      {source ? <Source>{source}</Source> : null}
      <InfoGrid
        items={[
          { label: '생몰', value: lifeText(person) },
          ...(person.courtesy ? [{ label: '자', value: person.courtesy }] : []),
          ...(person.home ? [{ label: '고향', value: person.home, wide: true }] : []),
          ...(person.father ? [{ label: '아버지', value: link(person.father) }] : []),
          ...(person.mother ? [{ label: '어머니', value: link(person.mother) }] : []),
          ...(person.spouse ? [{ label: `배우자${romance('spouse')}`, value: link(person.spouse) }] : []),
          ...(person.sworn
            ? [
                {
                  label: `의형제${romance('sworn')}`,
                  value: <span className={styles.links}>{person.sworn.map(link)}</span>,
                  wide: true,
                },
              ]
            : []),
          ...(person.served
            ? [{ label: '섬긴 세력', value: person.served.map(displayName).join(', '), wide: true }]
            : []),
        ]}
      />
      <p className={styles.meta}>생몰년, 가족, 세력은 게임 자료의 값이라 사서와 다를 수 있습니다.</p>
      {events.length > 0 ? (
        <>
          <h3 className={styles.group}>나오는 사건</h3>
          <EventList worldId={worldId} events={events} />
        </>
      ) : null}
    </article>
  );
}

export function SiteArticle({ site, landmarks }: { site: LoreSite; landmarks: readonly LoreLandmark[] }) {
  return (
    <article data-lore-site={site.name}>
      <InfoGrid
        items={[
          { label: '후한 때', value: `${site.province} ${site.commandery}`, wide: true },
          { label: '지금 위치', value: site.modern, wide: true },
        ]}
      />
      <p className={styles.text}>{site.text}</p>
      <Source>{site.source}</Source>
      {landmarks.length > 0 ? (
        <>
          <h3 className={styles.group}>명승 {landmarks.length}곳</h3>
          <LandmarkList landmarks={landmarks} />
        </>
      ) : null}
    </article>
  );
}

export function LandmarkList({ landmarks }: { landmarks: readonly LoreLandmark[] }) {
  return (
    <ul className={styles.entries}>
      {landmarks.map((row) => (
        <li key={`${row.site} ${row.name}`}>
          <h3>{row.name}</h3>
          <p className={styles.text}>{row.text}</p>
          <p className={styles.meta}>
            {row.era},{' '}
            <a href={row.url} target="_blank" rel="noreferrer">
              {row.source}
            </a>
          </p>
        </li>
      ))}
    </ul>
  );
}

export function EventList({
  worldId,
  events,
  sites,
}: {
  worldId: string;
  events: readonly LoreEvent[];
  sites?: Record<string, LoreSite> | undefined;
}) {
  return (
    <ul className={styles.entries}>
      {events.map((row) => (
        <li key={row.name}>
          <h3>
            {row.year}년 {row.name}
          </h3>
          <p className={styles.text}>{row.text}</p>
          <Source>{row.source}</Source>
          <p className={styles.links}>
            {row.people.map((name) => (
              <PersonLink key={name} worldId={worldId} name={name} />
            ))}
            {sites
              ? row.sites.map((id) =>
                  sites[id] ? <PlaceLink key={id} worldId={worldId} name={sites[id].name} /> : null,
                )
              : null}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function YearList({ years }: { years: readonly LoreYear[] }) {
  return (
    <ol className={styles.entries}>
      {years.map((row) => (
        <li key={row.text} className={styles.year}>
          <strong>{row.year}년</strong>
          <div>
            <p className={styles.text}>{row.text}</p>
            <p className={styles.meta}>{row.source}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function TermList({ terms }: { terms: readonly LoreTerm[] }) {
  return (
    <ul className={styles.entries}>
      {terms.map((row) => (
        <li key={row.name}>
          <h3>{row.name}</h3>
          <p className={styles.text}>{row.text}</p>
          <p className={styles.meta}>
            {row.kind}, {row.source}
          </p>
        </li>
      ))}
    </ul>
  );
}
