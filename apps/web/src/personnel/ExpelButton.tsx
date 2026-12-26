import { useState } from 'react';
import type { PersonnelMember } from './contract';
import { eulReul } from './request';
import styles from './Personnel.module.css';
import pageStyles from './PersonnelPage.module.css';

// 소속 장수 표의 추방 칸. 되돌릴 수 없으므로 한 번 확인하고, 사람 장수면 한 번 더 확인한다.
export function ExpelButton({
  member,
  label,
  busy,
  busyLabel,
  onExpel,
}: {
  member: PersonnelMember;
  label: string;
  busy: boolean | null;
  busyLabel: string;
  onExpel: (generalId: number) => void;
}) {
  const [step, setStep] = useState(0);
  if (!member.expellable) return <span className={styles.muted}>—</span>;
  if (busy)
    return (
      <span className={styles.busy} role="status">
        {busyLabel}
      </span>
    );
  const danger = `${styles.secondary} ${styles.danger} ${pageStyles.tap}`;
  if (step === 0)
    return (
      <button
        type="button"
        className={danger}
        aria-label={`${label} 추방`}
        disabled={busy === false}
        onClick={() => setStep(1)}
      >
        추방
      </button>
    );
  const last = step === (member.isHuman ? 2 : 1);
  return (
    <span className={styles.controls} role="group" aria-label={`${label} 추방 확인`}>
      <span role="status">
        {step === 1
          ? `${eulReul(label)} 나라에서 내보냅니다. 되돌릴 수 없습니다.`
          : '다른 사람이 맡은 장수입니다. 그래도 추방합니까?'}
      </span>
      <button
        type="button"
        className={danger}
        disabled={busy === false}
        onClick={() => {
          if (!last) return setStep(2);
          setStep(0);
          onExpel(member.generalId);
        }}
      >
        {last ? '추방 확인' : '계속'}
      </button>
      <button type="button" className={`${styles.secondary} ${pageStyles.tap}`} onClick={() => setStep(0)}>
        취소
      </button>
    </span>
  );
}
