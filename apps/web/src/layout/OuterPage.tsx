// 게임 밖 화면(로비, 계정, 알림, 도움말, 연습장)의 틀(D-131). 표지 그림 바탕, 위 띠 하나, 그 아래 게임과 같은 창.
import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import type { ReactNode } from 'react';
import styles from './OuterPage.module.css';

const COURT = 'apps/web/src/art/title/court.webp';
const court = hasPublicImage(COURT) ? { backgroundImage: `url("${publicImageUrl(COURT)}")` } : undefined;

export function OuterPage({
  title,
  actions,
  plain = false,
  children,
}: {
  title: ReactNode;
  /** 위 띠 오른쪽의 단추와 링크(kit-button). */
  actions?: ReactNode;
  /** 표지 그림을 깔지 않는다(전장이 화면을 채울 때). */
  plain?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.page} style={plain ? undefined : court}>
      <header className={`kit-bar-top ${styles.top}`}>
        <span className={styles.brand}>오픈삼국</span>
        <h1 className={styles.title}>{title}</h1>
        {actions ? <div className={styles.actions}>{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** 게임 밖 화면의 창 하나. 넓은 화면에서도 읽기 좋은 폭을 넘지 않는다. */
export function OuterWindow({ narrow = false, children }: { narrow?: boolean; children: ReactNode }) {
  return (
    <main className={`kit-window ${styles.window}`} data-narrow={narrow || undefined}>
      {children}
    </main>
  );
}
