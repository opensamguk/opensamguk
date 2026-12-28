import type { RealtimeStatus } from '../realtime/useWorldEvents';
import styles from './RealtimeStatusText.module.css';

const STATUS_TEXT: Record<RealtimeStatus, string | null> = {
  connecting: null,
  open: '실시간 연결됨',
  reconnecting: '다시 잇는 중',
};

// 연결 상태를 위쪽 띠에 작게 둔다. 끊긴 동안에도 화면은 그대로 쓸 수 있다.
export function RealtimeStatusText({ status }: { status: RealtimeStatus }) {
  const text = STATUS_TEXT[status];
  return (
    <span className={styles.status} data-realtime={status} data-testid="realtime-status" role="status">
      {text ? (
        <>
          <span className={status === 'open' ? styles.dotOn : styles.dotOff} aria-hidden="true" />
          {text}
        </>
      ) : null}
    </span>
  );
}
