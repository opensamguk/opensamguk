// 왼쪽 아래에 늘 보이는 최근 기록(INT-29). 누르면 기록 창을 연다. 보이는 값은 성 화면과 같은 home.get이다(devsam 동등성).
import type { Home } from '../game/types';
import { LogKindIcon } from '../text/RichText';
import styles from './StageCards.module.css';

export function LogCard({ home, onOpen }: { home: Home; onOpen: () => void }) {
  const logs = home.recentLogs.slice(0, 4);
  if (logs.length === 0) return null;
  return (
    <button type="button" className={styles.logs} onClick={onOpen} aria-label="기록 판 열기">
      {logs.map((log) => (
        <span key={log.id} className={styles.log}>
          <LogKindIcon kind={log.kind} />
          <span>{log.text}</span>
        </span>
      ))}
    </button>
  );
}
