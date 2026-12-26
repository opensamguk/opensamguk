import type { ReactNode } from 'react';
import styles from './Panel.module.css';

// 예턴 칸은 목록이 제 바탕을 가져 판을 깔지 않는다. 나머지 칸은 틀 한 장에 담는다 (D-122).
const BARE = new Set(['commands']);

// 메인 작업 화면의 한 칸. 원작 PanelCard처럼 머리글 한 줄 + 본문.
export function Panel({
  title,
  area,
  actions,
  children,
  flush,
  headingId,
}: {
  title: string;
  area?: string;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  headingId?: string;
}) {
  return (
    <section className={area && BARE.has(area) ? styles.bare : styles.panel} aria-label={title} data-main-area={area}>
      <header className={styles.head}>
        <h2 id={headingId} tabIndex={headingId ? -1 : undefined} className={styles.title}>
          {title}
        </h2>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </header>
      <div className={flush ? `${styles.body} ${styles.flush}` : styles.body}>{children}</div>
    </section>
  );
}

// 머리글·값 두 칸씩 늘어놓는 정보 격자 (원작 카드의 head/body 칸).
// wide 칸은 한 줄을 다 쓰고 값이 길면 줄을 바꾼다. 좁은 화면에서 긴 값(금·쌀 두 수)이 잘리지 않게 한다.
export function InfoGrid({
  items,
}: {
  items: ReadonlyArray<{ label: string; value: ReactNode; title?: string | undefined; wide?: boolean }>;
}) {
  return (
    <dl className={styles.grid}>
      {items.map((item) => (
        <div key={item.label} className={item.wide ? `${styles.cell} ${styles.wide}` : styles.cell} title={item.title}>
          <dt>{item.label}</dt>
          <dd className="num">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
