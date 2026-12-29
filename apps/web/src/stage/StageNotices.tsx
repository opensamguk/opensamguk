// 게임 화면 오른쪽 위 메뉴 아래에 뜨는 알림 묶음. 지금 손볼 일이 있을 때만 보인다.
// 실시간 끊김, 엔진 지연, 이용 제한, 발령 제안, 관직 요청, 장수 없음과 조회 실패를 담는다.
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { personnelKeys, usePersonnelApi } from '../personnel/contract';
import { OfferBox } from '../personnel/OfferBox';
import { useRealtimeStatus } from '../realtime/RealtimeContext';
import { SanctionNotice } from '../sanction/SanctionNotice';
import styles from './StageNotices.module.css';

export function StageNotices({
  worldId,
  officeRequests,
  engineStale,
  brief,
  children,
}: {
  worldId: string;
  /** 인사부에 들어온 관직 요청 수. */
  officeRequests: number;
  engineStale: boolean;
  /** 큰 창이 떠 있다. 창이 가리는 카드는 접고 연결 상태만 알린다. */
  brief: boolean;
  /** 장수가 없거나 내 정보를 읽지 못했을 때의 안내. */
  children?: ReactNode;
}) {
  const realtime = useRealtimeStatus();
  // 발령 제안의 조회와 답은 OfferBox가 맡는다. 휴대폰에서는 카드 대신 제안함 링크 한 줄로 보이므로 수만 함께 읽는다.
  const api = usePersonnelApi();
  const offers = useQuery({
    queryKey: personnelKeys.offers(worldId),
    queryFn: () => api.offers({ worldId }),
    enabled: false,
  });
  const offered = offers.data?.length ?? 0;
  return (
    <div className={styles.notices} data-brief={brief || undefined} data-testid="stage-notices">
      {realtime === 'reconnecting' ? <p className={styles.line}>연결이 끊겨 다시 잇는 중입니다</p> : null}
      {engineStale ? (
        <p className={styles.line} role="status">
          엔진 응답이 늦음
        </p>
      ) : null}
      {!brief && children ? <div className={`kit-paper ${styles.card}`}>{children}</div> : null}
      {brief ? null : (
        <SanctionNotice
          worldId={worldId}
          link={(failed) => (
            <Link
              to="/w/$worldId/me"
              params={{ worldId }}
              className={`${styles.line} ${failed ? styles.offerLine : styles.sanctionLine}`}
            >
              {failed ? '이용 상태를 불러오지 못했습니다' : '이용 제한 확인'}
            </Link>
          )}
        />
      )}
      {/* 발령 제안(T2-06, D11). 편집기와 형제라 답의 결과가 와도 예턴 초안과 지도 선택은 그대로다. */}
      {brief ? null : <OfferBox worldId={worldId} />}
      {!brief && offered > 0 ? (
        <Link to="/w/$worldId/inbox" params={{ worldId }} className={`${styles.line} ${styles.offerLine}`}>
          발령 제안 {offered}건
        </Link>
      ) : null}
      {!brief && officeRequests > 0 ? (
        <Link to="/w/$worldId/nation/personnel" params={{ worldId }} className={styles.line}>
          인사부, 관직 요청 {officeRequests}건
        </Link>
      ) : null}
    </div>
  );
}
