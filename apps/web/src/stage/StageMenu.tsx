// 게임 화면의 전체 메뉴에 드는 화면 목록(INT-25 국가와 내 장수 메뉴). 게임 안의 화면 이동은 모두 여기서 한다(D-131).
import { Link } from '@tanstack/react-router';
import { OFFICER_MIN_LEVEL } from '../operations/contract';
import { hanImage } from '../ui/kit';
import styles from './StageMenu.module.css';

/** 메뉴 한 칸: 그 일을 나타내는 물건 그림과 이름(D-122). */
function Name({ icon, children }: { icon: string; children: string }) {
  const src = hanImage(icon);
  return (
    <>
      {src ? <img src={src} alt="" width={30} height={30} className={styles.icon} /> : null}
      <span>{children}</span>
    </>
  );
}

export function StageMenu({
  worldId,
  nationId,
  cityKey,
  selectedCity,
  officerLevel,
  inbox = 0,
}: {
  worldId: string;
  nationId: number | null;
  /** 내 장수가 있는 도시. */
  cityKey: number | null;
  /** 지도에서 고른 도시. 기록 화면이 같은 도시를 연다. */
  selectedCity?: number | undefined;
  officerLevel: number;
  /** 제안함에 답을 기다리는 것의 수. */
  inbox?: number;
}) {
  const world = { params: { worldId }, className: styles.item };
  const nation = nationId === null ? null : { params: { worldId, nationId: String(nationId) }, className: styles.item };
  return (
    <>
      <nav className={styles.group} aria-label="국가 메뉴">
        <span className={styles.head}>국가</span>
        <Link to="/w/$worldId/nation/personnel" {...world}>
          <Name icon="icon-personnel">인사부</Name>
        </Link>
        <Link to="/w/$worldId/nation/turns" {...world}>
          <Name icon="icon-turns">국가 예턴</Name>
        </Link>
        <Link to="/w/$worldId/operations" {...world}>
          <Name icon="icon-operations">작전</Name>
        </Link>
        {/* 감찰은 직책자만 본다. */}
        {officerLevel >= OFFICER_MIN_LEVEL ? (
          <Link to="/w/$worldId/nation/inspection" {...world}>
            <Name icon="icon-inspection">감찰</Name>
          </Link>
        ) : null}
        <Link to="/w/$worldId/diplomacy" search={{ tab: 'nations' }} {...world}>
          <Name icon="icon-diplomacy">외교</Name>
        </Link>
        <Link to="/w/$worldId/nation/governance" {...world}>
          <Name icon="icon-nation">통치</Name>
        </Link>
        {nation ? (
          <Link to="/w/$worldId/nation/$nationId" hash="cities" {...nation}>
            <Name icon="icon-main">세력 도시</Name>
          </Link>
        ) : null}
        {nation ? (
          <Link to="/w/$worldId/nation/$nationId" {...nation}>
            <Name icon="icon-strategy">세력 장수</Name>
          </Link>
        ) : null}
      </nav>
      <nav className={styles.group} aria-label="내 장수 메뉴">
        <span className={styles.head}>내 장수</span>
        {cityKey !== null ? (
          <Link to="/w/$worldId/city/$cityKey" params={{ worldId, cityKey: String(cityKey) }} className={styles.item}>
            <Name icon="icon-domestic">현재 도시</Name>
          </Link>
        ) : null}
        <Link to="/w/$worldId/turns" {...world}>
          <Name icon="icon-turns">내 예턴</Name>
        </Link>
        <Link to="/w/$worldId/campaign" {...world}>
          <Name icon="icon-retinue">휘하와 부곡</Name>
        </Link>
        <Link to="/w/$worldId/campaign" hash="retinue-orders" {...world}>
          <Name icon="icon-military">장수 지시</Name>
        </Link>
        <Link to="/w/$worldId/inbox" {...world}>
          <Name icon="letter">제안함</Name>
          {inbox > 0 ? (
            <span className={styles.badge}>
              {inbox}
              <span className={styles.hidden}>건 대기</span>
            </span>
          ) : null}
        </Link>
        <Link to="/w/$worldId/me" {...world}>
          <Name icon="icon-affairs">내 정보</Name>
        </Link>
        <Link to="/w/$worldId/messages" {...world}>
          <Name icon="letter">메시지</Name>
        </Link>
      </nav>
      <nav className={styles.group} aria-label="공통 메뉴">
        <span className={styles.head}>공통</span>
        <Link to="/w/$worldId/map" {...world}>
          <Name icon="icon-map">지도</Name>
        </Link>
        <Link
          to="/w/$worldId/records"
          search={{ tab: 'general', ...(selectedCity === undefined ? {} : { city: selectedCity }) }}
          {...world}
        >
          <Name icon="icon-records">기록</Name>
        </Link>
        <Link to="/w/$worldId/ranking" search={{ tab: 'generals', by: 'dedication' }} {...world}>
          <Name icon="icon-ranking">순위</Name>
        </Link>
        <Link to="/w/$worldId/lore" search={{ tab: 'people' }} {...world}>
          <Name icon="icon-lore">사료집</Name>
        </Link>
        <Link to="/w/$worldId/tournament" search={{ tab: 'board' }} {...world}>
          <Name icon="icon-tournament">토너먼트</Name>
        </Link>
        <Link to="/w/$worldId/auction" search={{ tab: 'unique' }} {...world}>
          <Name icon="icon-auction">경매장</Name>
        </Link>
        <Link to="/w/$worldId/affairs" {...world}>
          <Name icon="icon-affairs">신상</Name>
        </Link>
        <Link to="/w/$worldId/survey" {...world}>
          <Name icon="icon-survey">설문</Name>
        </Link>
        <Link to="/w/$worldId/simulator" {...world}>
          <Name icon="icon-military">전투 시뮬레이터</Name>
        </Link>
        <Link to="/help/$doc" params={{ doc: 'index' }} className={styles.item}>
          <Name icon="icon-help">도움말</Name>
        </Link>
      </nav>
    </>
  );
}
