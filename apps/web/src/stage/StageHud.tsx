// 지도 위에 떠 있는 게임 화면 틀(D-122). 화면 가장자리에만 판을 두고 가운데는 비운다.
// 왼쪽 위는 상태 띠와 내 장수 목록, 위 가운데는 지금 보는 성, 오른쪽 위는 둥근 메뉴 다섯이다.
// 보이는 값은 home.get과 campaign.get 그대로다. 계산해서 지어낸 값은 두지 않는다.
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import type { CSSProperties, ReactNode } from 'react';
import { displayName, distinctNames, plainName, seatName } from '../game/names';
import type { Home } from '../game/types';
import { RealtimeStatusText } from '../messages/RealtimeStatusText';
import type { RealtimeStatus } from '../realtime/useWorldEvents';
import { Portrait } from '../portrait/Portrait';
import { pigment } from '../ui/color';
import { hanImage } from '../ui/kit';
import { CONDITION_LABEL, cityConditions } from './cityConditions';
import styles from './StageHud.module.css';

const n = (value: number) => value.toLocaleString('ko-KR');

/** 나라 색 네모 도장. 나라 이름 첫 글자를 새긴다. */
export function NationSeal({ nation, size = 24 }: { nation: { name: string; color: string } | null; size?: number }) {
  return (
    <span
      className={styles.seal}
      style={
        {
          '--seal': nation ? `rgb(${pigment(nation.color).join(' ')})` : '#6b5c49',
          '--size': `${size}px`,
        } as CSSProperties
      }
      aria-hidden="true"
    >
      {nation ? Array.from(plainName(nation.name))[0] : '野'}
    </span>
  );
}

/** 능력치 막대. 백을 넘는 능력도 칸을 넘지 않는다. */
function Stats({ of }: { of: Partial<Record<'leadership' | 'strength' | 'intel' | 'politics' | 'charm', unknown>> }) {
  const rows = [
    ['strength', '무'],
    ['intel', '지'],
    ['leadership', '통'],
    ['politics', '정'],
    ['charm', '매'],
  ] as const;
  return (
    <span className={styles.stats}>
      {rows.map(([key, label]) => {
        const value = of[key];
        return typeof value === 'number' ? (
          <span key={key} className={styles.stat} data-stat={key}>
            <span>{label}</span>
            <b>{value}</b>
            <i style={{ '--v': `${Math.min(100, value)}%` } as CSSProperties} />
          </span>
        ) : null;
      })}
    </span>
  );
}

/** 왼쪽 위 상태 띠: 날짜와 다음 턴, 금과 쌀. 얼굴과 이름은 바로 아래 장수 목록이 보인다. */
export function StatusStrip({
  home,
  message,
  date,
  next,
  clockMode,
  realtime,
}: {
  home: Home | undefined;
  /** 장수가 없거나 아직 못 읽었을 때의 한 줄. */
  message: string;
  date: string;
  /** 다음 턴까지 남은 시간이나 월드 상태(일시 정지, 종료). */
  next: string;
  clockMode: string | undefined;
  realtime: RealtimeStatus;
}) {
  const general = home?.general;
  return (
    <header className={styles.status} data-testid="stage-status">
      <span className={styles.date}>
        <strong data-testid="game-date">{date || '날짜 확인 중'}</strong>
        <span
          data-testid="next-turn"
          data-next-turn-at={home?.nextTurnAt ?? undefined}
          data-clock-mode={clockMode}
          aria-live="off"
        >
          {next}
        </span>
        <RealtimeStatusText status={realtime} />
      </span>
      {general ? (
        <span className={styles.purse} aria-label="내 자원">
          <span title="금">
            <Glyph name="coins" size={20} />
            <b>{n(general.gold)}</b>
          </span>
          <span title="쌀">
            <Glyph name="rice" size={20} />
            <b>{n(general.rice)}</b>
          </span>
        </span>
      ) : (
        <span className={styles.me}>{message}</span>
      )}
    </header>
  );
}

export function Glyph({ name, size }: { name: string; size: number }) {
  const src = hanImage(name);
  return src ? <img src={src} alt="" width={size} height={size} className={styles.glyph} /> : null;
}

export interface RailGeneral {
  id: number;
  name: string;
  portraitId: number | null;
  cityKey: number;
  leadership: number;
  strength: number;
  intel: number;
  politics?: number | undefined;
  charm?: number | undefined;
  /** 거느린 병력. 부곡을 맡지 않았으면 0이고, 볼 수 없으면 null이다. */
  troops: number | null;
}

/** 왼쪽 장수 목록. 얼굴을 누르면 그 장수가 있는 곳으로 간다. 줄을 누르면 그 장수를 고른다. */
export function GeneralRail({
  home,
  troops,
  retinue,
  cityName,
  countdown,
  selectedId,
  onVisit,
  onPick,
  children,
}: {
  home: Home;
  /** 내가 실제로 거느린 병력. 아직 모르면 null이다. */
  troops: number | null;
  retinue: readonly RailGeneral[];
  cityName: (key: number) => string;
  countdown: string;
  selectedId: number | null;
  onVisit: (cityKey: number, generalId: number) => void;
  onPick: (generalId: number) => void;
  children?: ReactNode;
}) {
  const me = home.general;
  const nation = home.nation ?? null;
  const first = home.turnsPreview[0];
  const doing = first && 'commandKey' in first && first.commandKey ? (first as { name?: string }).name : null;
  const labelOf = distinctNames([me, ...retinue]);
  const row = (general: RailGeneral, mine: boolean) => {
    const name = labelOf(general.name);
    const place = cityName(general.cityKey);
    return (
      <li key={general.id} className={styles.general} data-mine={mine || undefined} data-on={selectedId === general.id}>
        <button
          type="button"
          className={styles.faceButton}
          onClick={() => onVisit(general.cityKey, general.id)}
          aria-label={`${name}에게 가기: ${place}`}
        >
          <Portrait id={general.portraitId} name={name} variant="portrait" size={mine ? 92 : 56} decorative />
        </button>
        <button
          type="button"
          className={styles.generalBody}
          onClick={() => onPick(general.id)}
          aria-pressed={selectedId === general.id}
          aria-label={mine ? `${name}: 명령 고르기` : `${name}: 휘하 지시 열기`}
        >
          <span className={styles.generalName}>
            <strong>{name}</strong>
            <span title="병력">
              <Glyph name="troops" size={17} />
              {general.troops === null ? '—' : n(general.troops)}
            </span>
          </span>
          {mine ? (
            <span className={styles.generalSeat}>
              <i
                className={styles.swatch}
                style={{ background: nation ? `rgb(${pigment(nation.color).join(' ')})` : '#6b5c49' }}
              />
              {nation ? `${plainName(nation.name)} ${seatName(me)}` : '재야'}
            </span>
          ) : null}
          <span className={styles.generalDoing}>
            <span>
              {place}{' '}
              <b>
                {mine
                  ? (doing ?? '예턴 없음')
                  : general.troops === null
                    ? ''
                    : general.troops > 0
                      ? '부곡 지휘'
                      : '대기'}
              </b>
            </span>
            {mine ? <time>{countdown}</time> : null}
          </span>
          <Stats of={general} />
        </button>
      </li>
    );
  };
  return (
    <section className={styles.rail} aria-label="내 장수 목록" data-testid="stage-rail">
      <ul className={styles.generals}>
        {row(
          {
            ...me,
            troops,
            politics: 'politics' in me && typeof me.politics === 'number' ? me.politics : undefined,
            charm: 'charm' in me && typeof me.charm === 'number' ? me.charm : undefined,
          },
          true,
        )}
        {retinue.map((general) => row(general, false))}
      </ul>
      {children}
    </section>
  );
}

export interface Medal {
  key: string;
  label: string;
  /** 화면 읽기에 쓰는 이름. 보이는 이름표와 다를 때만 준다. */
  title?: string;
  icon: string;
  badge?: number;
  /** 배지를 풀어 읽는 글. 없으면 개수만 읽는다. */
  badgeNote?: string;
  /** 서둘러 볼 것이 있다(외교 서신). 배지 색이 바뀐다. */
  urgent?: boolean;
  on?: boolean;
  /** 누르면 열리는 것의 id. 펼침 상태를 함께 알린다. */
  controls?: string;
  onPress: () => void;
}

/** 오른쪽 위 둥근 놋쇠 메뉴. 다섯을 넘기지 않는다. 나머지는 '전체'에 접는다. */
export function Medals({ items }: { items: readonly Medal[] }) {
  return (
    <nav className={styles.medals} aria-label="판 열기" data-testid="stage-dock">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className={styles.medal}
          data-medal={item.key}
          onClick={item.onPress}
          aria-label={
            item.badge
              ? `${item.title ?? item.label}, ${item.badgeNote || `${item.badge}건`}`
              : (item.title ?? item.label)
          }
          {...(item.controls
            ? { 'aria-expanded': item.on === true, 'aria-controls': item.controls }
            : { 'aria-pressed': item.on === true })}
        >
          <span className={styles.medalFace}>
            <Glyph name={item.icon} size={34} />
          </span>
          <span className={styles.medalLabel}>{item.label}</span>
          {item.badge ? (
            <span className={styles.badge} data-urgent={item.urgent || undefined}>
              {item.badge > 99 ? '99+' : item.badge}
            </span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}

/** 위 가운데 성 띠: 나라 도장, 성 이름, 다섯 살림과 지금 벌어진 일. 누르면 도시 판을 연다. */
export function CityStrip({
  name,
  grade,
  nation,
  city,
  empty,
  onOpen,
}: {
  name: string;
  grade: string | null;
  nation: { name: string; color: string } | null;
  city: Home['city'];
  empty?: number | undefined;
  onOpen: () => void;
}) {
  const record = (city ?? {}) as Record<string, unknown>;
  const cells = (
    [
      ['인구', 'population', 'populationMax'],
      ['농업', 'agriculture', 'agricultureMax'],
      ['상업', 'commerce', 'commerceMax'],
      ['치안', 'security', 'securityMax'],
      ['수비', 'defence', 'defenceMax'],
      ['성벽', 'wall', 'wallMax'],
    ] as const
  ).flatMap(([label, key, maxKey]) => {
    const value = record[key];
    const max = record[maxKey];
    return typeof value === 'number' ? [{ label, value, max: typeof max === 'number' ? max : null }] : [];
  });
  const conditions = city ? cityConditions(city) : [];
  return (
    <section className={styles.city} aria-label={`${name} 성`} data-testid="stage-city">
      <button type="button" className={styles.cityBar} onClick={onOpen} aria-label={`${name}: 도시 판 열기`}>
        <NationSeal nation={nation} size={34} />
        <strong className={styles.cityName}>
          {name}
          {grade ? <small>{grade}</small> : null}
        </strong>
        {cells.map(({ label, value, max }) => (
          <span key={label} className={styles.cell} title={max === null ? undefined : `${label} 최대 ${n(max)}`}>
            <span>{label}</span>
            <b>{n(value)}</b>
            {max ? <i style={{ '--v': `${Math.min(100, (value / max) * 100)}%` } as CSSProperties} /> : null}
          </span>
        ))}
        {empty === undefined ? null : (
          <span className={styles.cell}>
            <span>빈 터</span>
            <b>{n(empty)}</b>
          </span>
        )}
        {conditions.slice(0, 3).map((key) => (
          <span key={key} className={styles.condition}>
            {hasPublicImage(`apps/web/src/art/city/state/${key}.webp`) ? (
              <img src={publicImageUrl(`apps/web/src/art/city/state/${key}.webp`)} alt="" width={26} height={26} />
            ) : null}
            {CONDITION_LABEL[key]}
          </span>
        ))}
      </button>
    </section>
  );
}

/** 자주 쓰는 명령 다섯. 화면 위에 둥글게 떠서 바로 고른다. */
const QUICK: ReadonlyArray<{ key: string; label: string; icon: string }> = [
  { key: 'move', label: '이동', icon: 'icon-map' },
  { key: 'train', label: '훈련', icon: 'icon-military' },
  { key: 'farm', label: '농업', icon: 'icon-domestic' },
  { key: 'commerce', label: '상업', icon: 'coins' },
  { key: 'recruit', label: '모병', icon: 'troops' },
];

export function QuickCommands({
  general,
  onPick,
  onClose,
}: {
  general: { name: string; portraitId: number | null };
  onPick: (commandKey: string) => void;
  onClose: () => void;
}) {
  const name = displayName(general.name);
  return (
    <section className={styles.quick} aria-label={`${name}: 자주 쓰는 명령`} data-testid="stage-quick">
      <button type="button" className={styles.quickFace} onClick={onClose} aria-label="자주 쓰는 명령 닫기">
        <Portrait id={general.portraitId} name={name} variant="icon" shape="round" size={78} decorative />
        <span className={styles.medalLabel}>{name}</span>
      </button>
      {QUICK.map((item, index) => (
        <button
          key={item.key}
          type="button"
          className={styles.quickItem}
          style={{ '--i': index } as CSSProperties}
          onClick={() => onPick(item.key)}
        >
          <span className={styles.medalFace}>
            <Glyph name={item.icon} size={42} />
          </span>
          <span className={styles.medalLabel}>{item.label}</span>
        </button>
      ))}
    </section>
  );
}
