import type { OfficeNote } from './contract';
import styles from './Personnel.module.css';

// 관직의 맡은 일, 녹봉, 원전 (D-119). 석을 확인하지 못한 자리는 녹봉을 적지 않는다.
export function OfficeNoteText({ note }: { note: OfficeNote }) {
  return (
    <p className={styles.officeNote}>
      {note.duty} {note.salary === null ? '' : `녹봉 ${note.salary}. `}
      {note.source}
    </p>
  );
}
