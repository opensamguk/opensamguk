import { hanImage } from '../ui/kit';
import styles from './GameLayout.module.css';

/** 다음 턴까지 남은 비율. 시각을 모르거나 턴 길이가 없으면 null이다. */
export function clockLeft(seconds: number | null, turnMinutes: number | undefined): number | null {
  if (seconds === null || !turnMinutes) return null;
  return Math.min(1, Math.max(0, seconds / (turnMinutes * 60)));
}

// 다음 턴까지 남은 시간을 물시계로 보인다 (D-122). 같은 값이 옆에 글자로 있으므로 그림은 화면 읽기에서 뺀다.
export function WaterClock({ seconds, turnMinutes }: { seconds: number | null; turnMinutes: number | undefined }) {
  const left = clockLeft(seconds, turnMinutes);
  const jar = hanImage('clock-jar');
  const stick = hanImage('clock-stick');
  if (left === null || !jar || !stick) return null;
  return (
    <span className={styles.clock} aria-hidden="true" style={{ ['--left' as string]: left.toFixed(3) }}>
      <img src={stick} alt="" className={styles.clockStick} />
      <img src={jar} alt="" className={styles.clockJar} />
    </span>
  );
}
