import { hasPublicImage, publicImageUrl } from '@opensamguk/shared/public-images';
import { useId, type ReactNode } from 'react';
import styles from './AuthPage.module.css';

// 계정 화면 공용 틀 (INT-29 화면 개편, 사용자 승인 시안 「좋아 이대로」). 표지 인물이 화면 왼쪽을 채우고,
// 오른쪽 세로 칸에 로고와 키트 창 하나를 둔다. 창 안에 장식 제목과 양식을 둔다. 곁 칸(공개 지도)과 아래 띠(중원 정세)는 있으면 단다.
const KEYART = 'apps/web/src/art/title/heroes.webp';
const LOGO = 'apps/web/src/art/title/logo-gold.webp';
const keyartUrl = hasPublicImage(KEYART) ? publicImageUrl(KEYART) : null;
const logoUrl = hasPublicImage(LOGO) ? publicImageUrl(LOGO) : null;

export function AuthScreen({
  title,
  children,
  aside,
  footer,
}: {
  title: string;
  children: ReactNode;
  /** 창 아래에 붙는 판. 로그인의 공개 지도 탭. */
  aside?: ReactNode;
  /** 화면 맨 아래 띠. 로그인의 중원 정세. */
  footer?: ReactNode;
}) {
  const titleId = useId();
  return (
    <main className={styles.screen} style={keyartUrl ? { backgroundImage: `url("${keyartUrl}")` } : undefined}>
      <div className={styles.brand}>
        {logoUrl ? (
          <img className={styles.logo} src={logoUrl} alt="오픈삼국" width={960} height={616} />
        ) : (
          <p className={styles.logoText}>오픈삼국</p>
        )}
      </div>
      <div className={styles.stage}>
        <section className={`kit-window ${styles.window}`} aria-labelledby={titleId}>
          <h1 id={titleId} className={`kit-title ${styles.title}`}>
            {title}
          </h1>
          {children}
        </section>
        {aside ? <div className={`kit-window ${styles.aside}`}>{aside}</div> : null}
      </div>
      {footer ? <div className={styles.footer}>{footer}</div> : null}
    </main>
  );
}
